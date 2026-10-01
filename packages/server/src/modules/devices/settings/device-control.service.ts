import { Inject, Injectable } from '@nestjs/common';
import { AppException, UI_MESSAGES, type DoorCommand } from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter, type AuditWriteInput } from '../../audit/audit.writer';
import { addressOf, connectionGap, DeviceClients } from '../connection/device-clients';
import { EXPECTED_DOWNTIME_MS } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException } from '../connection/device-errors';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceLanes } from '../runtime/device-lanes';
import { doorControlBody, DOOR_CONTROL_PATH, REBOOT_PATH } from './door-control';

/**
 * Door control and reboot (step 120; stage2 plan, «Настройки, сеть,
 * управление дверью»). The operator waits on both: the terminal's refusal
 * comes back as a `device.*` error (toDeviceException), nothing is retried
 * behind the operator's back — a door that opens a minute late is worse than
 * a refusal the operator sees now.
 *
 * The door goes through the lane with the `door` priority: first in the queue,
 * and in the reserved slot when the main one is busy (a 20-second face capture
 * must not hold up "open the door"). The reboot is an ordinary `settings` task.
 *
 * The journal entry is written after the terminal accepted the command, in a
 * transaction of its own (CLAUDE.md, «Устройства», п. 4: the device is never
 * talked to inside a transaction). A refused command changed nothing on the
 * door, so there is nothing to journal; a server stop between the answer and
 * the entry loses it — the terminal's own event (3/0x400…0x403, Remote Reboot
 * 3/0x7b) is in the passage log all the same.
 */
@Injectable()
export class DeviceControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly lanes: DeviceLanes,
    private readonly clients: DeviceClients,
    private readonly connections: DeviceConnections,
  ) {}

  async door(deviceId: string, command: DoorCommand, actor: User): Promise<void> {
    const device = await this.reachable(deviceId);
    // Built before the task: a password under another key fails here, not in the lane.
    const main = this.clients.clientOf(device);
    const reserved = this.clients.doorClientOf(device);
    const body = doorControlBody(command);

    await this.deviceCall(device, () =>
      this.lanes.laneOf(device.id).run('door', ({ signal, slot }) =>
        // The reserved slot runs beside the main one: its own nonce context.
        (slot === 'reserved' ? reserved : main).request({ method: 'PUT', path: DOOR_CONTROL_PATH, body, contentType: 'application/xml', signal }),
      ),
    );

    await this.journal({
      type: 'device.doorControlled',
      actor,
      target: { device },
      params: { name: device.name, command: UI_MESSAGES.devices.doorCommandSummary(command) },
    });
  }

  /**
   * `devices.manage`, not `devices.control`: a reboot takes the terminal
   * off the line for everyone, not only opens a door (plan, «Права»).
   */
  async reboot(deviceId: string, actor: User): Promise<void> {
    const device = await this.reachable(deviceId);
    const client = this.clients.clientOf(device);

    await this.deviceCall(device, () =>
      this.lanes.laneOf(device.id).run('settings', ({ signal }) => client.request({ method: 'PUT', path: REBOOT_PATH, signal })),
    );
    // Before the journal write: the terminal may drop off before it commits.
    this.connections.expectDowntime(device.id, Date.now() + EXPECTED_DOWNTIME_MS);

    await this.journal({ type: 'device.rebooted', actor, target: { device }, params: { name: device.name } });
  }

  /**
   * Enabled, configured, the password accepted, not quarantined, and on the
   * line — as the adoption (step 116). Not necessarily adopted: a command to
   * the door sends no one's data to the terminal. A quarantined one is another
   * terminal answering at the device's address: it gets nothing from us until
   * the operator confirms it.
   */
  private async reachable(deviceId: string): Promise<RuntimeDevice> {
    const device = await this.repository.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');
    const params = { name: device.name, deviceId: device.id };

    if (!device.enabled) throw new AppException('device.disabled', params);
    if (connectionGap(device) !== null) throw new AppException('device.notConfigured', params);
    if (device.authFailedAt !== null) throw new AppException('device.authStopped', params);
    if (device.adoptionState === 'replaced') throw new AppException('device.quarantined', params);
    if (this.connections.onlineSince(device.id) === null) throw new AppException('device.notOnline', params);
    return device;
  }

  private async deviceCall<T>(device: RuntimeDevice, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof IsapiError) {
        // Stored before the operator hears of it: a restart must not spend another attempt (ADR-0012).
        if (error.kind === 'authFailed') await this.connections.recordAuthFailure(device);
        throw toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
      }
      throw error;
    }
  }

  private async journal(entry: AuditWriteInput): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, entry);
      return { result: undefined };
    });
  }
}
