import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req } from '@nestjs/common';
import { saveTelegramBotSchema, type SaveTelegramBotDto, type TelegramBotView } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { TelegramBotService } from './telegram-bot.service';

// Изменения закрыты в ограниченном режиме лицензии (ADR-0032, п. 9): @AllowInRestrictedMode не ставится.
@Controller('telegram/bot')
export class TelegramBotController {
  constructor(private readonly bot: TelegramBotService) {}

  @Get()
  @RequirePermissions('notifications.view')
  view(): Promise<TelegramBotView> {
    return this.bot.view();
  }

  @Put()
  @RequirePermissions('notifications.manage')
  save(
    @Body(new ZodValidationPipe(saveTelegramBotSchema)) dto: SaveTelegramBotDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<TelegramBotView> {
    return this.bot.save(dto, request.user);
  }

  /** Проверка связи `getMe` сейчас; неудача — не ошибка запроса, а статус в ответе. */
  @Post('check')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.OK)
  check(): Promise<TelegramBotView> {
    return this.bot.check();
  }
}
