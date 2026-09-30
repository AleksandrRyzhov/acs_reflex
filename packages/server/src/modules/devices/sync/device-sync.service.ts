import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  DEVICE_SYNC_FAILURES_LIMIT,
  personaFullName,
  type DeviceSyncFailure,
  type DeviceSyncOverview,
  type DeviceSyncQueue,
  type PersonaDeviceSync,
  type SyncErrorView,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonasRepository } from '../../personas/personas.repository';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { DeviceSemaphores } from '../runtime/semaphore';
import { DeviceSyncRepository, type PersonaErrorRow } from './device-sync.repository';
import { DeviceSyncExecutor, writablePartsOf } from './sync-executor';
import { syncQueueOf } from './sync-queue';
import { deviceProfileOf, waitingPersonas } from './sync-round-preparer';
import { SyncTrigger } from './sync-trigger';
import { TerminalPins } from './terminal-pins';

/**
 * The sync status for the operator (step 118; stage2 plan, «Синхронизация на
 * терминал»): of a device — the round in flight, the queue by phases, the
 * refusals; of an employee — where they are and where they wait. And «Перезалить
 * всё».
 *
 * The queue is the reconcile run at the moment of the request, read-only
 * (tens of ms for 5000 people, ADR-0019), not the last round's plan: a change
 * the operator just saved shows at once, and «all synced» is a fact, not a
 * memory. Without the template allocation of a round: a group that has just
 * got this device has no number yet, its people show up in the queue after
 * the first round gives it one — a second later.
 *
 * Nothing of the terminal here: its state is what the system recorded.
 */
@Injectable()
export class DeviceSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    private readonly sync: DeviceSyncRepository,
    private readonly personas: PersonasRepository,
    private readonly executor: DeviceSyncExecutor,
    private readonly trigger: SyncTrigger,
    private readonly pins: TerminalPins,
    private readonly semaphores: DeviceSemaphores,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async overview(deviceId: string): Promise<DeviceSyncOverview> {
    const device = await this.devices.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');

    // The page re-reads on every progress frame (1 s during an upload): the
    // reconcile shares the devices' database limit with the rounds (Pi).
    const [queue, failures] = await this.semaphores.database.use(() =>
      Promise.all([this.queueOf(device), this.sync.findPersonaErrorsPage(this.prisma, deviceId, DEVICE_SYNC_FAILURES_LIMIT)]),
    );
    const names = await this.personas.findNamesByIdsIncludingDeleted(
      this.prisma,
      failures.rows.map((row) => row.personaId),
    );

    const status = this.executor.statusOf(deviceId);
    return {
      deviceId,
      running: status?.running ?? false,
      progress: status?.progress ?? null,
      lastRoundAt: status?.lastRoundAt ? new Date(status.lastRoundAt).toISOString() : null,
      deep: this.trigger.deepStateOf(deviceId),
      errors: (status?.errors ?? []).map(errorView),
      queue,
      failures: failures.rows.flatMap((row): DeviceSyncFailure[] => {
        // A physically deleted person takes the row with it (CASCADE): a name is always there.
        const name = names.get(row.personaId);
        if (!name) return [];
        return [
          {
            personaId: row.personaId,
            fio: personaFullName(name),
            deleted: name.deleted,
            error: rowError(row),
            errorClass: row.errorClass,
            retryAt: row.retryAt?.toISOString() ?? null,
            updatedAt: row.updatedAt.toISOString(),
          },
        ];
      }),
      failuresTotal: failures.total,
    };
  }

  /**
   * The employee on every device they are to be on (their group's), or still
   * are on (a row: written, refused, waiting to be erased). One targeted
   * reconcile per device — ≤ 40, each by one id.
   */
  async personaDevices(personaId: string): Promise<PersonaDeviceSync[]> {
    const persona = await this.personas.findById(this.prisma, personaId);
    if (!persona) throw new AppException('common.notFound');

    return this.semaphores.database.use(async () => {
      const [groupDevices, rows] = await Promise.all([
        this.sync.findGroupDeviceIds(this.prisma, persona.accessGroupId),
        this.sync.findPersonaRows(this.prisma, personaId),
      ]);
      const rowOf = new Map(rows.map((row) => [row.deviceId, row]));
      const devices = await this.devices.findRuntimeDevicesByIds(this.prisma, [...new Set([...groupDevices, ...rowOf.keys()])]);

      const result: PersonaDeviceSync[] = [];
      for (const device of devices) {
        const row = rowOf.get(device.id);
        const base = { deviceId: device.id, deviceName: device.name };
        const profile = deviceProfileOf(device).profile;
        if (device.adoptionState !== 'adopted' || profile === null) {
          result.push({ ...base, state: 'inactive', pending: null, error: null });
          continue;
        }
        if (row?.error) {
          result.push({ ...base, state: 'failed', pending: null, error: rowError(row.error) });
          continue;
        }
        const [divergence] = await this.sync.reconcilePersonas(this.prisma, device.id, profile, [personaId]);
        if (divergence) {
          result.push({ ...base, state: 'pending', pending: divergence.kind, error: null });
        } else if (row?.written) {
          result.push({ ...base, state: 'synced', pending: null, error: null });
        } else {
          // In the group, not desired yet: the group has no template number on
          // the device — the first round gives it one, or numbers ran out (the
          // device's page says so). Either way the person is not there yet.
          result.push({ ...base, state: 'pending', pending: 'add', error: null });
        }
      }
      return result;
    });
  }

  /**
   * «Перезалить всё» (step 118; plan, «Права, аудит»: «полная
   * пересинхронизация»). Everything the system wrote to the terminal is
   * marked for rewriting (`markWrittenForRewrite`), templates included
   * (`forgetWrittenTemplates`); the journal entry's `audit.committed` asks
   * the device's full round (sync-scope: `device`), and the rounds work
   * through it by their budget, revocations still first.
   *
   * Allowed offline: it is a mark in the database, the rounds come with the
   * connection. A round in flight may record a person after the mark with
   * the hash it has just written — that person is written as of now, not
   * rewritten twice.
   */
  async fullResync(deviceId: string, actor: User): Promise<void> {
    const device = await this.devices.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');
    const params = { name: device.name, deviceId: device.id };
    if (device.adoptionState === 'replaced') throw new AppException('device.quarantined', params);
    // Nothing is written to a device not adopted: adoption itself is the full upload.
    if (device.adoptionState !== 'adopted') throw new AppException('device.notAdopted', params);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.sync.markWrittenForRewrite(tx, deviceId);
      await this.sync.forgetWrittenTemplates(tx, deviceId);
      await this.audit.write(tx, {
        type: 'device.fullResyncRequested',
        actor,
        target: { device: { id: device.id, name: device.name } },
        params: { name: device.name },
      });
      return { result: undefined };
    });
    // Class-a refusals are dropped with the mark; paused kinds of work go too.
    this.executor.resume(deviceId);
  }

  /** `null` — the device is not synced: not adopted, or the limits for `UserInfo` are unknown. */
  private async queueOf(device: RuntimeDevice): Promise<DeviceSyncQueue | null> {
    if (device.adoptionState !== 'adopted') return null;
    const profile = deviceProfileOf(device).profile;
    if (profile === null) return null;
    const [templates, personas, failures] = await Promise.all([
      this.sync.reconcileTemplates(this.prisma, device.id),
      this.sync.reconcilePersonas(this.prisma, device.id, profile),
      this.sync.findPersonaFailures(this.prisma, device.id),
    ]);
    const waiting = waitingPersonas(personas, failures, new Date(), this.pins.keyId);
    return syncQueueOf({ personas, templates, waiting, writable: writablePartsOf(device) });
  }
}

function errorView(error: AppException): SyncErrorView {
  return { code: error.code, message: error.message };
}

/** The message as the executor rendered it at the refusal — with the device and the reason. */
function rowError(row: PersonaErrorRow): SyncErrorView {
  return { code: row.errorCode, message: row.errorText };
}
