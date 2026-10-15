import { Controller, Get } from '@nestjs/common';
import type { DeliveryLogResponse } from '@reflex/shared';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { NotificationOutbox } from './notification-outbox';

/** Журнал отправки (шаг 162): последние 500 записей из памяти, новые сверху, и счётчики по каналам. */
@Controller('notifications')
export class NotificationLogController {
  constructor(private readonly outbox: NotificationOutbox) {}

  @Get('log')
  @RequirePermissions('notifications.view')
  log(): DeliveryLogResponse {
    return { records: this.outbox.history(), stats: this.outbox.stats() };
  }
}
