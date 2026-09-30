import { Inject, Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { fromDbDate } from '../../../common/time/date-only';
import { PrismaService } from '../../../database/prisma.service';
import { DevicesRepository } from '../devices.repository';
import { terminalPayloadProfile, type TerminalPayloadProfile } from '../payload/payload-profile';
import { DeviceSyncRepository, type PersonaDivergence, type PersonaFailure } from './device-sync.repository';
import { DeviceTemplateAllocator } from './device-template-allocator';
import { planRound, SYNC_ROUND_BUDGET, type RoundBudget, type RoundPlan, type WritableParts } from './round-planner';
import { syncInputHash } from './sync-failures';
import type { SyncRequest } from './sync-runner';

export type PreparedRound = {
  /** `null` — nothing can be planned: the device is gone, or its limits are unknown (`errors`). */
  readonly plan: RoundPlan | null;
  /** What `UserInfo` is built with on this device; `null` exactly when `plan` is. */
  readonly profile: TerminalPayloadProfile | null;
  /**
   * Device-level errors for the device status (step 112): numbers ran out for
   * some groups (the rest are planned), the terminal did not report a limit
   * the `UserInfo` builder needs (nobody is planned).
   */
  readonly errors: readonly AppException[];
};

export type PrepareOptions = {
  /** What «the retry time has come» is measured against. */
  readonly now?: Date;
  /** The parts the executor can write (step 112: no cards and faces before steps 113–114). */
  readonly writable?: WritableParts;
};

/**
 * The database part of a round (step 111; stage2 plan, «Раунды»: «подготовка
 * в БД — выделение номеров шаблонов, сверка»).
 *
 * One transaction for the allocation and both reconciliations: the people are
 * reconciled against the template numbers this very allocation gave out. Apart,
 * a group getting its number between the two would make its people «not
 * desired» in one read and «desired» in the next — a deletion and a re-upload
 * for nothing. No `AuditWriter` inside, so a plain `$transaction`: there is no
 * «after commit» to reach (_PATTERNS.md, «Транзакции и аудит»).
 *
 * Nothing of the terminal here: the plan goes to the executor, which sends it
 * outside the transaction (CLAUDE.md, «Устройства», п. 4).
 */
@Injectable()
export class SyncRoundPreparer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    private readonly allocator: DeviceTemplateAllocator,
    private readonly sync: DeviceSyncRepository,
    @Inject(SYNC_ROUND_BUDGET) private readonly budget: RoundBudget,
  ) {}

  async prepare(deviceId: string, request: SyncRequest, options: PrepareOptions = {}): Promise<PreparedRound> {
    const now = options.now ?? new Date();
    return this.prisma.$transaction(async (tx) => {
      const device = await this.devices.findRuntimeDevice(tx, deviceId);
      if (device === null) return { plan: null, profile: null, errors: [] };

      const capabilities = device.capabilities;
      const profile = capabilities
        ? terminalPayloadProfile({
            employeeNoMaxLength: capabilities.employeeNoMaxLength,
            nameMaxBytes: capabilities.nameMaxBytes,
            validMinDate: fromDbDate(capabilities.validMinDate),
            validMaxDate: fromDbDate(capabilities.validMaxDate),
          })
        : { profile: null, missing: ['UserInfo'] };
      if (profile.profile === null) {
        // Guessing a limit would either cut names needlessly or get a bare
        // `badJsonContent` for everybody (ADR-0018, п. 14): nobody is planned.
        const features = profile.missing.join(', ');
        return {
          plan: null,
          profile: null,
          errors: [new AppException('device.unsupported', { name: device.name, deviceId, features })],
        };
      }

      const allocation = await this.allocator.allocate(tx, deviceId);
      const templates = await this.sync.reconcileTemplates(tx, deviceId);
      const personaIds = request.scope.kind === 'personas' ? request.scope.personaIds : undefined;
      const personas = await this.sync.reconcilePersonas(tx, deviceId, profile.profile, personaIds);
      const backoff = waitingPersonas(personas, await this.sync.findPersonaFailures(tx, deviceId), now);

      const plan = planRound({ personas, templates, hot: request.hot, backoff, writable: options.writable }, this.budget);
      return { plan, profile: profile.profile, errors: allocation.error ? [allocation.error] : [] };
    });
  }
}

/**
 * Who the round leaves alone (ADR-0019, п. 16): a person whose retry time
 * has not come (class b), and a person the terminal refused for its data
 * (class a) while the data are the same — the same write would be refused
 * the same way. Deletions are never held (the planner does not look).
 */
function waitingPersonas(
  personas: readonly PersonaDivergence[],
  failures: readonly PersonaFailure[],
  now: Date,
): Set<string> {
  const desired = new Map(personas.flatMap((item) => (item.kind === 'delete' ? [] : [[item.personaId, item.desired] as const])));
  const waiting = new Set<string>();
  for (const failure of failures) {
    const target = desired.get(failure.personaId);
    if (target === undefined) continue;
    const pausing = failure.retryAt !== null && failure.retryAt > now;
    const sticky = failure.errorClass === 'data' && failure.errorInputHash === syncInputHash(target);
    if (pausing || sticky) waiting.add(failure.personaId);
  }
  return waiting;
}
