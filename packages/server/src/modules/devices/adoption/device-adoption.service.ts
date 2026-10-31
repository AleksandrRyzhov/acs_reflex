import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  type AdoptDeviceDto,
  type DeviceAdoptionInspection,
  type DeviceIdentity,
  type DeviceItem,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { addressOf, connectionGap, DeviceClients } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException, type DeviceLabel } from '../connection/device-errors';
import { modelCheckRefusal } from '../connection/device-model-check';
import { parseDeviceIdentity } from '../connection/device-profile';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { DevicesService } from '../devices.service';
import type { AccessDeviceDriver } from '../driver/access-device-driver';
import { driverLimits } from '../driver/driver-limits';
import { IsapiError } from '../isapi/isapi-errors';
import type { DeviceLane } from '../runtime/device-lane';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSyncRepository } from '../sync/device-sync.repository';
import { SYNC_DRIVER_FACTORY, type SyncDriverFactory } from '../sync/sync-executor';

/** A device that may be adopted now, with what talking to it takes. */
type Adoptable = {
  readonly device: RuntimeDevice;
  readonly label: DeviceLabel;
  readonly lane: DeviceLane;
  readonly driver: AccessDeviceDriver;
};

/**
 * Adoption of a device (step 116; stage2 plan, «Принятие устройства, чужие
 * люди, замена»).
 *
 * Until adopted, the system writes nothing to a terminal and reads none of its
 * passages (sync and event ingestion take adopted devices only): the people
 * on it are numbered by whoever ran it before (ADR-0016). Adoption wipes it
 * and hands it to the sync:
 *
 * 1. `inspect` — how many people the terminal holds now. All of them are
 *    strangers: a terminal not adopted carries nothing of ours. A replaced
 *    one neither — the operator confirmed it is another terminal (step 96),
 *    so adoption is also the second half of a replacement: the wipe, the full
 *    upload, and the new event epoch the quarantine opened (step 100).
 * 2. `adopt` — the operator confirmed deleting exactly what they saw. The
 *    terminal is read again; another number of people, or another terminal
 *    answering, is a refusal — nothing the operator did not see is deleted.
 *    Then everyone off the terminal, plans and templates cleared
 *    (`clearAll`), and one transaction: `adopted`, the identity pinned (a
 *    change of it is a quarantine from now on, step 94), what the sync
 *    believed written forgotten, the journal. `audit.committed` of
 *    `device.adopted` starts the full sync (sync-scope); the event cursor
 *    starts at the terminal's latest event (no history) or, after a
 *    replacement, where the quarantine put it.
 *
 * Every exchange goes through the device's lane and outside the transaction
 * (CLAUDE.md, «Устройства», п. 2, 4). The wipe is idempotent: a failure half
 * way leaves the device `new`, the operator inspects and adopts again.
 */
@Injectable()
export class DeviceAdoptionService {
  /**
   * Adoptions in flight. Without it, a second click could wipe the terminal
   * after the first adoption committed and the sync started writing to it.
   * In memory: one server drives the terminals.
   */
  private readonly adopting = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly sync: DeviceSyncRepository,
    private readonly devices: DevicesService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly lanes: DeviceLanes,
    private readonly clients: DeviceClients,
    private readonly connections: DeviceConnections,
    @Inject(SYNC_DRIVER_FACTORY) private readonly driverOf: SyncDriverFactory,
  ) {}

  async inspect(id: string): Promise<DeviceAdoptionInspection> {
    const target = await this.adoptable(id);
    const identity = await this.readIdentity(target);
    const persons = await this.countPersons(target);
    return { persons, serialNumber: identity.serialNumber };
  }

  async adopt(id: string, dto: AdoptDeviceDto, actor: User): Promise<DeviceItem> {
    if (this.adopting.has(id)) {
      const device = await this.repository.findById(this.prisma, id);
      throw new AppException('device.adoptionInProgress', { name: device?.name ?? '', deviceId: id });
    }
    this.adopting.add(id);
    try {
      await this.adoptOnce(id, dto, actor);
    } finally {
      this.adopting.delete(id);
    }
    return this.devices.get(id);
  }

  private async adoptOnce(id: string, dto: AdoptDeviceDto, actor: User): Promise<void> {
    const target = await this.adoptable(id);
    const { device } = target;
    const params = { name: device.name, deviceId: device.id };

    const identity = await this.readIdentity(target);
    const persons = await this.countPersons(target);
    if (persons !== dto.expectedPersons || identity.serialNumber !== dto.serialNumber) {
      throw new AppException('device.adoptionStale', { ...params, persons });
    }
    await this.assertSerialFree(device, identity);

    // `revoke`: taking everybody off is a revocation — it goes before event
    // pages, settings and uploads, only a door command overtakes it.
    await this.deviceCall(target.label, () => target.lane.run('revoke', ({ signal }) => target.driver.clearAll({ signal })));

    let adopted: boolean;
    try {
      adopted = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Conditional: quarantined or adopted meanwhile — nothing is recorded.
        if (!(await this.repository.markAdopted(tx, id, identity))) return { result: false };
        await this.sync.forgetTerminal(tx, id);

        const auditTarget = { device: { id: device.id, name: device.name } };
        await this.audit.write(tx, { type: 'device.cleared', actor, target: auditTarget, params: { name: device.name } });
        if (persons > 0) {
          await this.audit.write(tx, {
            type: 'device.foreignPersonsRemoved',
            actor,
            target: auditTarget,
            params: { name: device.name, count: persons },
          });
        }
        await this.audit.write(tx, { type: 'device.adopted', actor, target: auditTarget, params: { name: device.name } });
        return { result: true };
      });
    } catch (error) {
      // Another device got this terminal between the check and the commit.
      if (isUniqueViolation(error)) await this.assertSerialFree(device, identity);
      throw error;
    }
    if (!adopted) throw await this.notNew(id);
  }

  /**
   * `new`, enabled, configured, the password accepted, and on the line: the
   * lane talks to it right now. A quarantined device is confirmed first (step 96).
   */
  private async adoptable(id: string): Promise<Adoptable> {
    const device = await this.repository.findRuntimeDevice(this.prisma, id);
    if (!device) throw new AppException('common.notFound');
    const params = { name: device.name, deviceId: device.id };

    if (device.adoptionState !== 'new') throw await this.notNew(id);
    if (!device.enabled) throw new AppException('device.disabled', params);
    const gap = connectionGap(device);
    if (gap === 'modelUnknown') throw new AppException('device.modelUnknown', params);
    if (gap !== null) throw new AppException('device.notConfigured', params);
    // The model the terminal reported when it was connected (ADR-0046, п. 7),
    // before any exchange: a terminal of another model is not adopted — and not wiped.
    const refusal = modelCheckRefusal(device, device);
    if (refusal) throw refusal;
    if (device.authFailedAt !== null) throw new AppException('device.authStopped', params);
    if (this.connections.onlineSince(id) === null || device.capabilities === null) {
      throw new AppException('device.notOnline', params);
    }

    // No guessing (CLAUDE.md, «Устройства», п. 10): the sync would refuse such
    // a terminal too — adopting it would wipe it for nothing.
    const limits = driverLimits(device.capabilities);
    if (limits.limits === null) {
      throw new AppException('device.unsupported', { ...params, features: limits.missing.join(', ') });
    }

    return {
      device,
      label: { id: device.id, name: device.name, address: addressOf(device) },
      lane: this.lanes.laneOf(device.id),
      driver: this.driverOf(device, limits.limits),
    };
  }

  private async readIdentity({ device, label, lane }: Adoptable): Promise<DeviceIdentity> {
    const client = this.clients.clientOf(device);
    return this.deviceCall(label, () =>
      lane.run('settings', async ({ signal }) =>
        parseDeviceIdentity(
          (await client.request({ method: 'GET', path: '/ISAPI/System/deviceInfo', timeout: 'probe', signal })).xml(),
        ),
      ),
    );
  }

  /**
   * One page of the search: its `totalMatches` counts everybody. Not
   * `UserInfo/Count` — the search is what the driver has, and the terminal
   * answers it whatever it says of counters. Only the number leaves the
   * driver: the search answer holds every pin (ADR-0011, п. 13).
   */
  private async countPersons({ label, lane, driver }: Adoptable): Promise<number> {
    const page = await this.deviceCall(label, () =>
      lane.run('settings', ({ signal }) => driver.listUsers(randomUUID(), 0, { signal })),
    );
    return page.totalMatches;
  }

  private async assertSerialFree(device: RuntimeDevice, identity: DeviceIdentity): Promise<void> {
    if (identity.serialNumber === null) return;
    const holder = await this.repository.findBySerialNumber(this.prisma, identity.serialNumber);
    if (holder && holder.id !== device.id) {
      throw new AppException('device.serialNumberTaken', { name: holder.name, deviceId: holder.id });
    }
  }

  private async notNew(id: string): Promise<AppException> {
    const device = await this.repository.findById(this.prisma, id);
    if (!device) return new AppException('common.notFound');
    const params = { name: device.name, deviceId: device.id };
    return device.adoptionState === 'replaced'
      ? new AppException('device.quarantined', params)
      : new AppException('device.alreadyAdopted', params);
  }

  private async deviceCall<T>(label: DeviceLabel, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof IsapiError) throw toDeviceException(error, label);
      throw error;
    }
  }
}
