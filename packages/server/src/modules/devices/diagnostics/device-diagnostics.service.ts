import { Injectable } from '@nestjs/common';
import {
  AppException,
  DEVICE_CONNECTION_STATES,
  type DeviceConnectionState,
  type DeviceDiagnostics,
  type DevicesHealth,
} from '@reflex/shared';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { EventsPartitionService } from '../../events/events-partition.service';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceSecretKeyCheckService } from '../credentials/device-secret-key-check.service';
import { DevicesRepository } from '../devices.repository';
import { DeviceEventStreams } from '../events/device-event-streams';
import { DeviceEvents } from '../events/device-events';
import { DevicePassagePhotos } from '../events/device-passage-photos';
import { PassagePhotoStorage } from '../events/passage-photo-storage';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSyncExecutor } from '../sync/sync-executor';
import { isIntercomModel } from '../../intercom/intercom-catalog';
import { SipDiagnostics } from '../../intercom/sip/sip-diagnostics';
import { SipRegistrationWatch, SIP_REGISTRATION_GRACE_MS } from '../../intercom/sip/sip-registration-watch';
import { IntercomPhonebookSync } from '../intercom/intercom-phonebook-sync';
import { DeviceExchangeLog } from './device-exchange-log';

/**
 * Health and diagnostics of the devices (step 125; plan, «Права, аудит, SSE,
 * health»). Both are read from what the runtime keeps in memory: nothing is
 * sent to a terminal and nothing is written for them.
 *
 * - `health()` — `/api/health`, no session: counts and flags only, never a
 *   name, an address or an id. One query (the device rows, ≤ 40) — the
 *   connection state of a device outside the runtime is decided by its row.
 * - `diagnostics(id)` — `devices.view`: response time, the latest exchange
 *   errors, the stream and its subscription slots, the intake.
 */
@Injectable()
export class DeviceDiagnosticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    private readonly connections: DeviceConnections,
    private readonly events: DeviceEvents,
    private readonly streams: DeviceEventStreams,
    private readonly passagePhotos: DevicePassagePhotos,
    private readonly passagePhotoStorage: PassagePhotoStorage,
    private readonly executor: DeviceSyncExecutor,
    private readonly lanes: DeviceLanes,
    private readonly exchanges: DeviceExchangeLog,
    private readonly secretKeyCheck: DeviceSecretKeyCheckService,
    private readonly partitions: EventsPartitionService,
    private readonly sip: SipDiagnostics,
    private readonly phonebook: IntercomPhonebookSync,
    private readonly config: AppConfigService,
  ) {}

  private readonly watch = new SipRegistrationWatch();

  async diagnostics(deviceId: string): Promise<DeviceDiagnostics> {
    const device = await this.devices.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');
    const stream = this.streams.statusOf(deviceId);
    return {
      deviceId,
      exchanges: this.exchanges.statsOf(deviceId),
      recentErrors: this.exchanges.errorsOf(deviceId),
      queued: this.lanes.queuedOf(deviceId),
      // Slots as the terminal declared them at connection. How many other
      // software holds now is DeployInfo — a request to the terminal, and the
      // diagnostics do not load it (stream refusals say «no free slot» anyway).
      stream: { ...stream, subscribeSlots: device.capabilities?.subscribeSlots ?? null },
      events: this.events.statusOf(deviceId),
      passagePhotos: this.passagePhotos.statusOf(deviceId),
      // Домофония выключена (ADR-0052): строк SIP и справочника нет.
      sip: this.config.intercomEnabled ? this.sip.view(deviceId) : null,
      phonebook: this.config.intercomEnabled ? await this.phonebook.lineOf(deviceId) : null,
    };
  }

  async health(now: number = Date.now()): Promise<DevicesHealth> {
    const statuses = await this.connections.statuses();
    const byState = Object.fromEntries(DEVICE_CONNECTION_STATES.map((state) => [state, 0])) as Record<DeviceConnectionState, number>;
    const events = { maxLagSeconds: null as number | null, failing: 0, pollOnly: 0, storageAlarms: 0 };
    const sync = { running: 0, pending: 0, failing: 0 };

    for (const status of statuses) {
      byState[status.state] += 1;

      const intake = this.events.statusOf(status.deviceId);
      if (intake) {
        if (intake.error) events.failing += 1;
        if (intake.storageAlarmAt) events.storageAlarms += 1;
        // The lag of a device that is not on the line is its connection state,
        // counted above. Online and never read since — from the connection.
        const readAt = intake.lastFetchAt ?? status.since;
        if (status.state === 'online' && readAt !== null) {
          const lag = Math.max(0, Math.floor((now - Date.parse(readAt)) / 1000));
          events.maxLagSeconds = Math.max(events.maxLagSeconds ?? 0, lag);
        }
      }
      if (this.streams.statusOf(status.deviceId).state === 'pollOnly') events.pollOnly += 1;

      const round = this.executor.statusOf(status.deviceId);
      if (round) {
        if (round.running) sync.running += 1;
        if (round.progress) sync.pending += Math.max(0, round.progress.total - round.progress.done);
        sync.pending += round.deferred;
        if (round.errors.length > 0) sync.failing += 1;
      }
    }

    return {
      total: statuses.length,
      byState,
      events,
      sync,
      eventsPartitionsAhead: this.partitions.monthsAhead(new Date(now)),
      passagePhotosLowSpace: this.passagePhotoStorage.lowSpace() !== null,
      credentialsKeyMismatch: this.secretKeyCheck.mismatch,
      sipNotRegistered: await this.sipNotRegistered(statuses, now),
    };
  }

  /** Домофония выключена (ADR-0052) — проверки SIP нет: регистрации и не ждём. */
  private async sipNotRegistered(statuses: Awaited<ReturnType<DeviceConnections['statuses']>>, now: number): Promise<boolean> {
    if (!this.config.intercomEnabled) return false;
    const online = new Set(statuses.filter((status) => status.state === 'online').map((status) => status.deviceId));
    const adopted = await this.prisma.device.findMany({
      where: { enabled: true, adoptionState: 'adopted' },
      select: { id: true, catalogModel: true },
    });
    const watching: string[] = [];
    for (const device of adopted) {
      if (!isIntercomModel(device.catalogModel)) continue;
      watching.push(device.id);
      this.watch.observe(device.id, online.has(device.id) && !this.sip.registered(device.id), now);
    }
    this.watch.retain(watching);
    return this.watch.stale(now, SIP_REGISTRATION_GRACE_MS);
  }
}
