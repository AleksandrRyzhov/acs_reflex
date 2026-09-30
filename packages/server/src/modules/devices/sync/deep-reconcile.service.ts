import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { connectionGap } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { DeviceSyncExecutor } from './sync-executor';
import { SyncTrigger } from './sync-trigger';

/**
 * Why an operator's «now» cannot be queued, as a clear refusal (steps 117–118):
 * the trigger decides by the same conditions (adopted, enabled, online) and
 * the last tick. `null` — it can be asked.
 */
export function syncRefusal(device: RuntimeDevice): AppException | null {
  const params = { name: device.name, deviceId: device.id };
  if (device.adoptionState === 'replaced') return new AppException('device.quarantined', params);
  if (device.adoptionState !== 'adopted') return new AppException('device.notAdopted', params);
  if (!device.enabled) return new AppException('device.disabled', params);
  if (connectionGap(device) !== null) return new AppException('device.notConfigured', params);
  if (device.authFailedAt !== null) return new AppException('device.authStopped', params);
  return null;
}

/**
 * The operator's buttons that only queue work in the device's sync slot:
 * «Глубокая сверка» (step 117) and «Синхронизировать» (step 118). The answer
 * does not wait — listing 5000 people takes about a minute; the page follows
 * the status (`device.syncProgress`), the journal gets «удалено N».
 */
@Injectable()
export class DeepReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly connections: DeviceConnections,
    private readonly trigger: SyncTrigger,
    private readonly executor: DeviceSyncExecutor,
  ) {}

  async request(id: string, actor: User): Promise<void> {
    const device = await this.syncableOrThrow(id);
    if (!this.trigger.requestDeep(id, actor)) throw notOnline(device);
  }

  /**
   * «Синхронизировать» (step 118): a full round now, with the kinds of work a
   * device-level refusal paused (`DeviceSyncExecutor.resume`). No journal entry — it
   * changes nothing by itself; what the round does to the terminal is the
   * sync's own business, as with the 5-minute safety round.
   */
  async requestSync(id: string): Promise<void> {
    const device = await this.syncableOrThrow(id);
    // Before the round is asked: the round it starts tries the paused kinds of work too.
    this.executor.resume(id);
    if (!this.trigger.requestFull(id)) throw notOnline(device);
  }

  private async syncableOrThrow(id: string): Promise<RuntimeDevice> {
    const device = await this.repository.findRuntimeDevice(this.prisma, id);
    if (!device) throw new AppException('common.notFound');
    const refusal = syncRefusal(device);
    if (refusal) throw refusal;
    // Online by the connection, but not reached by a tick yet — seconds; the same answer.
    if (this.connections.onlineSince(id) === null) throw notOnline(device);
    return device;
  }
}

function notOnline(device: RuntimeDevice): AppException {
  return new AppException('device.notOnline', { name: device.name, deviceId: device.id });
}
