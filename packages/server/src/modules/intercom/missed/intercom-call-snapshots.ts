import { Inject, Injectable, Logger } from '@nestjs/common';
import { DeviceClients } from '../../devices/connection/device-clients';
import { IsapiDriver } from '../../devices/driver/isapi-driver';
import { DeviceLanes } from '../../devices/runtime/device-lanes';
import { IntercomDevices } from '../intercom-devices';
import { videoChannelOf } from '../media/rtsp-session';
import { INTERCOM_SNAPSHOT_SETTINGS, IntercomSnapshotStore, type IntercomSnapshotSettings } from './intercom-snapshot-store';

/**
 * Снимок звонящего в начале звонка (шаг 217): `GET Streaming/channels/<канал>/picture`
 * в очереди устройства с приоритетом двери. Канал — тот же, что у видео хаба
 * (`device_capabilities.video_channel`, не сообщил — 101), чтобы снимок и видео шли с одной камеры.
 * Кадр живёт в памяти до итога вызова; ответили — его просто бросают.
 */
@Injectable()
export class IntercomCallSnapshots {
  private readonly logger = new Logger(IntercomCallSnapshots.name);

  constructor(
    private readonly devices: IntercomDevices,
    private readonly clients: DeviceClients,
    private readonly lanes: DeviceLanes,
    private readonly store: IntercomSnapshotStore,
    @Inject(INTERCOM_SNAPSHOT_SETTINGS) private readonly settings: IntercomSnapshotSettings,
  ) {}

  /**
   * JPEG или `null`: снимки выключены, терминал не на связи, не ответил за
   * `takeTimeoutMs` (вместе с ожиданием очереди) или ответил не JPEG. Не бросает.
   */
  take(deviceId: string): Promise<Uint8Array | null> {
    if (!this.store.enabled) return Promise.resolve(null);
    const deadline = AbortSignal.timeout(this.settings.takeTimeoutMs);
    const taking = this.fetch(deviceId, deadline).catch((error: unknown) => {
      this.logger.warn(`Intercom snapshot of device ${deviceId} not taken: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    // Подстраховка поверх сигнала: ни DNS, ни база не держат вызов дольше срока.
    const timeout = new Promise<null>((resolve) => {
      if (deadline.aborted) resolve(null);
      deadline.addEventListener('abort', () => resolve(null), { once: true });
    });
    return Promise.race([taking, timeout]);
  }

  private async fetch(deviceId: string, deadline: AbortSignal): Promise<Uint8Array> {
    const device = await this.devices.available(deviceId);
    const main = this.clients.clientOf(device);
    const reserved = this.clients.doorClientOf(device);
    const channel = videoChannelOf(device);
    return this.lanes
      .laneOf(device.id)
      .run(
        'door',
        ({ signal, slot }) => new IsapiDriver(slot === 'reserved' ? reserved : main, null).picture(channel, { signal }),
        { signal: deadline },
      );
  }
}
