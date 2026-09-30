import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { connectionGap } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { SyncTrigger } from './sync-trigger';

/**
 * «Глубокая сверка» by the operator (step 117; the button is step 118). Only
 * queues it: listing 5000 people takes about a minute, the answer does not
 * wait — the journal gets «удалено N» when strangers were found.
 *
 * The checks are for a clear refusal; the trigger decides by the same
 * conditions (adopted, enabled, online) and the last tick.
 */
@Injectable()
export class DeepReconcileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly connections: DeviceConnections,
    private readonly trigger: SyncTrigger,
  ) {}

  async request(id: string, actor: User): Promise<void> {
    const device = await this.repository.findRuntimeDevice(this.prisma, id);
    if (!device) throw new AppException('common.notFound');
    const params = { name: device.name, deviceId: device.id };

    if (device.adoptionState === 'replaced') throw new AppException('device.quarantined', params);
    if (device.adoptionState !== 'adopted') throw new AppException('device.notAdopted', params);
    if (!device.enabled) throw new AppException('device.disabled', params);
    if (connectionGap(device) !== null) throw new AppException('device.notConfigured', params);
    if (device.authFailedAt !== null) throw new AppException('device.authStopped', params);
    // Online by the connection, but not reached by a tick yet — seconds; the same answer.
    if (this.connections.onlineSince(id) === null || !this.trigger.requestDeep(id, actor)) {
      throw new AppException('device.notOnline', params);
    }
  }
}
