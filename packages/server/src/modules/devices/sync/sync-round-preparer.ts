import { Inject, Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { fromDbDate } from '../../../common/time/date-only';
import { PrismaService } from '../../../database/prisma.service';
import { DevicesRepository } from '../devices.repository';
import { terminalPayloadProfile } from '../payload/payload-profile';
import { DeviceSyncRepository } from './device-sync.repository';
import { DeviceTemplateAllocator } from './device-template-allocator';
import { planRound, SYNC_ROUND_BUDGET, type RoundBudget, type RoundPlan } from './round-planner';
import type { SyncRequest } from './sync-runner';

export type PreparedRound = {
  /** `null` — nothing can be planned: the device is gone, or its limits are unknown (`errors`). */
  readonly plan: RoundPlan | null;
  /**
   * Device-level errors for the device status (step 112): numbers ran out for
   * some groups (the rest are planned), the terminal did not report a limit
   * the `UserInfo` builder needs (nobody is planned).
   */
  readonly errors: readonly AppException[];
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

  /**
   * @param backoff people whose retry time has not come — the executor keeps
   *   it (step 112); see `planRound`.
   */
  async prepare(deviceId: string, request: SyncRequest, backoff: ReadonlySet<string> = new Set()): Promise<PreparedRound> {
    return this.prisma.$transaction(async (tx) => {
      const device = await this.devices.findRuntimeDevice(tx, deviceId);
      if (device === null) return { plan: null, errors: [] };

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
        return { plan: null, errors: [new AppException('device.unsupported', { name: device.name, deviceId, features })] };
      }

      const allocation = await this.allocator.allocate(tx, deviceId);
      const templates = await this.sync.reconcileTemplates(tx, deviceId);
      const personaIds = request.scope.kind === 'personas' ? request.scope.personaIds : undefined;
      const personas = await this.sync.reconcilePersonas(tx, deviceId, profile.profile, personaIds);

      const plan = planRound({ personas, templates, hot: request.hot, backoff }, this.budget);
      return { plan, errors: allocation.error ? [allocation.error] : [] };
    });
  }
}
