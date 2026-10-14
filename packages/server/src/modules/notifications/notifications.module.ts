import { Module } from '@nestjs/common';
import { MasterKeyCipher } from '../../common/crypto/master-key-cipher';
import { AppConfigService } from '../../config/app-config.service';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { TelegramBotController } from './telegram/telegram-bot.controller';
import { TelegramBotRepository } from './telegram/telegram-bot.repository';
import { TELEGRAM_SECRET_CIPHER, TelegramBotService } from './telegram/telegram-bot.service';
import { TelegramBotState } from './telegram/telegram-bot-state';
import { DEFAULT_TELEGRAM_API_BASE, TELEGRAM_API_BASE } from './telegram/telegram-client';

// Рассылки (этап 5, ADR-0032). Шаг 159 — бот: настройки, клиент Bot API, состояние.
// TelegramBotState экспортируется — health (telegram.unreachable, telegram.keyMismatch).
// Шифр — фабрикой от PIN_MASTER_KEY, как DEVICE_SECRET_CIPHER; адрес Bot API —
// провайдер, чтобы тесты подставили фейк.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [TelegramBotController],
  providers: [
    TelegramBotRepository,
    TelegramBotState,
    TelegramBotService,
    {
      provide: TELEGRAM_SECRET_CIPHER,
      useFactory: (config: AppConfigService) => new MasterKeyCipher(config.pinMasterKey, 'telegram'),
      inject: [AppConfigService],
    },
    { provide: TELEGRAM_API_BASE, useValue: DEFAULT_TELEGRAM_API_BASE },
  ],
  exports: [TelegramBotService, TelegramBotState],
})
export class NotificationsModule {}
