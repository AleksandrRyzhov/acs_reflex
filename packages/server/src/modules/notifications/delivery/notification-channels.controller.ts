import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  AppException,
  deliveryChannelParamSchema,
  type DeliveryChannel,
  type DeliveryChannelState,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { AllowInRestrictedMode } from '../../license/allow-in-restricted-mode.decorator';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { NotificationOutbox } from './notification-outbox';

/**
 * Состояние каналов доставки и «Отправить сейчас» (шаг 188; ADR-0035, п. 8).
 * Данные не меняются — аудита нет. Проверка связи открыта и в ограниченном
 * режиме лицензии: досылка тревог не должна от неё зависеть.
 */
@Controller('notifications')
export class NotificationChannelsController {
  constructor(private readonly outbox: NotificationOutbox) {}

  @Get('channels')
  @RequirePermissions('notifications.view')
  channels(): DeliveryChannelState[] {
    return this.outbox.channelStates();
  }

  /** Проверка связи сейчас; не удалась — не ошибка запроса, а `paused` в ответе. */
  @Post('channels/:channel/retry')
  @RequirePermissions('notifications.manage')
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  async retry(
    @Param('channel', new ZodValidationPipe(deliveryChannelParamSchema)) channel: DeliveryChannel,
  ): Promise<DeliveryChannelState> {
    const state = await this.outbox.retryNow(channel);
    if (state.state === 'off') throw new AppException('notifications.channelOff', { channel });
    return state;
  }
}
