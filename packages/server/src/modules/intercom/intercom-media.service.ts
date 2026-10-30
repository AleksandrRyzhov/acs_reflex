import { Inject, Injectable } from '@nestjs/common';
import { AppException, UI_MESSAGES } from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DevicesRepository, type RuntimeDevice } from '../devices/devices.repository';
import { IntercomMediaHub, type MediaReservation } from './media/intercom-media-hub';

/**
 * Допуск к видео терминала (шаг 175): устройство принято, включено и на связи;
 * место под зрителя есть; запись `intercom.videoOpened` в журнал — одна на
 * открытие потока. Всё это до заголовков ответа: отказ уходит обычным JSON.
 */
@Injectable()
export class IntercomMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly connections: DeviceConnections,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly hub: IntercomMediaHub,
  ) {}

  async admit(deviceId: string, actor: User): Promise<MediaReservation> {
    const device = await this.repository.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');
    await this.assertAvailable(device);

    const reservation = this.hub.reserve(device);
    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.audit.write(tx, { type: 'intercom.videoOpened', actor, target: { device }, params: { name: device.name } });
        return { result: undefined };
      });
    } catch (error) {
      this.hub.release(reservation);
      throw error;
    }
    return reservation;
  }

  /** Состояние словами — то же, что в колонке «Связь» списка устройств. */
  private async assertAvailable(device: RuntimeDevice): Promise<void> {
    if (device.enabled && device.adoptionState === 'adopted' && this.connections.onlineSince(device.id) !== null) return;
    let state: string;
    if (!device.enabled) state = UI_MESSAGES.devices.states.disabled;
    else if (device.adoptionState === 'new') state = UI_MESSAGES.intercom.stateNotAdopted;
    else state = UI_MESSAGES.devices.states[(await this.connections.status(device.id)).state];
    throw new AppException('intercom.deviceUnavailable', { name: device.name, deviceId: device.id, state });
  }
}
