import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req } from '@nestjs/common';
import {
  saveMailSettingsSchema,
  sendTestMailSchema,
  type MailSettingsView,
  type SaveMailSettingsDto,
  type SendTestMailDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { MailSettingsService } from './mail-settings.service';

// Изменения закрыты в ограниченном режиме лицензии (как у бота): @AllowInRestrictedMode не ставится.
@Controller('mail/settings')
export class MailSettingsController {
  constructor(private readonly mail: MailSettingsService) {}

  @Get()
  @RequirePermissions('notifications.view')
  view(): Promise<MailSettingsView> {
    return this.mail.view();
  }

  @Put()
  @RequirePermissions('notifications.manage')
  save(
    @Body(new ZodValidationPipe(saveMailSettingsSchema)) dto: SaveMailSettingsDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<MailSettingsView> {
    return this.mail.save(dto, request.user);
  }

  /** Вход на SMTP сейчас; неудача — не ошибка запроса, а статус в ответе. */
  @Post('check')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.OK)
  check(): Promise<MailSettingsView> {
    return this.mail.check();
  }

  /** Проверочное письмо на любой адрес, мимо получателей; не больше 5 в час. */
  @Post('test')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  sendTest(
    @Body(new ZodValidationPipe(sendTestMailSchema)) dto: SendTestMailDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.mail.sendTest(dto, request.user);
  }
}
