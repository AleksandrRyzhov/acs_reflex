import { Inject, Injectable } from '@nestjs/common';
import type { User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import { IntercomDevices } from './intercom-devices';
import { IntercomMediaHub, type MediaReservation } from './media/intercom-media-hub';

/**
 * Допуск к видео терминала (шаг 175): устройство принято, включено и на связи;
 * место под зрителя есть; запись `intercom.videoOpened` в журнал — одна на
 * открытие потока. Всё это до заголовков ответа: отказ уходит обычным JSON.
 *
 * `journal: false` — поток вызова (шаг 179, решение заказчика 2026-11-08): у
 * вызова свои строки (ответ, конец, дверь), а превью у каждого адресата писало
 * бы «Открыто видео» на каждый звонок — шум в журнале и запись на SD.
 */
@Injectable()
export class IntercomMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: IntercomDevices,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly hub: IntercomMediaHub,
  ) {}

  async admit(deviceId: string, actor: User, options: { journal?: boolean } = {}): Promise<MediaReservation> {
    const device = await this.devices.available(deviceId);

    const reservation = this.hub.reserve(device);
    if (options.journal === false) return reservation;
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
}
