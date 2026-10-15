import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  createTelegramRecipientSchema,
  entityIdSchema,
  saveNotificationRecipientSchema,
  type CreateTelegramRecipientDto,
  type NotificationRecipientItem,
  type SaveNotificationRecipientDto,
  type TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { NotificationRecipientsService } from './notification-recipients.service';

// Общие маршруты — для любого канала; создание и подключение — свои у канала (почта — шаг 170).
// Изменения закрыты в ограниченном режиме лицензии (ADR-0032, п. 9): @AllowInRestrictedMode не ставится.
@Controller('notification-recipients')
export class NotificationRecipientsController {
  constructor(private readonly recipients: NotificationRecipientsService) {}

  @Get()
  @RequirePermissions('notifications.view')
  list(): Promise<NotificationRecipientItem[]> {
    return this.recipients.list();
  }

  @Post('telegram')
  @RequirePermissions('notifications.manage')
  createTelegram(
    @Body(new ZodValidationPipe(createTelegramRecipientSchema)) dto: CreateTelegramRecipientDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<TelegramRecipientLinkResponse> {
    return this.recipients.createTelegram(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('notifications.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveNotificationRecipientSchema)) dto: SaveNotificationRecipientDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRecipientItem> {
    return this.recipients.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.recipients.remove(id, request.user);
  }

  /** Новый код подключения; у получателя с чатом прежний чат отвязывается. */
  @Post(':id/telegram-link')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.OK)
  issueTelegramLink(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<TelegramRecipientLinkResponse> {
    return this.recipients.issueTelegramLink(id, request.user);
  }

  @Post(':id/telegram-confirm')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.OK)
  confirmTelegram(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRecipientItem> {
    return this.recipients.confirmTelegram(id, request.user);
  }

  /** «Проверка связи с СКУД «Рефлекс»» через очередь доставки (шаг 162); итог — в журнале отправки. */
  @Post(':id/test')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  sendTest(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<void> {
    return this.recipients.sendTest(id);
  }

  @Post(':id/telegram-reject')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.OK)
  rejectTelegram(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRecipientItem> {
    return this.recipients.rejectTelegram(id, request.user);
  }
}
