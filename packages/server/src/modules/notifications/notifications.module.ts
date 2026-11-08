import { Module } from '@nestjs/common';
import { MasterKeyCipher } from '../../common/crypto/master-key-cipher';
import { AppConfigService } from '../../config/app-config.service';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { PersonasModule } from '../personas/personas.module';
import { TerritoriesModule } from '../territories/territories.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { ReportsModule } from '../reports/reports.module';
import { ReportDeliveriesController } from './deliveries/report-deliveries.controller';
import { ReportDeliveriesRepository } from './deliveries/report-deliveries.repository';
import { ReportDeliveriesService } from './deliveries/report-deliveries.service';
import {
  REPORT_DELIVERY_SCHEDULER_ENABLED,
  ReportDeliveryScheduler,
} from './deliveries/report-delivery-scheduler';
import { NotificationChannelsController } from './delivery/notification-channels.controller';
import { NotificationLogController } from './delivery/notification-log.controller';
import { NotificationOutbox, RECIPIENT_DIRECTORY } from './delivery/notification-outbox';
import { NotificationRecipientDirectory } from './delivery/notification-recipient-directory';
import { OUTBOX_CLOCK, systemOutboxClock } from './delivery/outbox-clock';
import { FoldStore } from './delivery/fold-store';
import { FoldRepository } from './delivery/fold.repository';
import { OutboxRepository } from './delivery/outbox.repository';
import {
  DEFAULT_OUTBOX_STORE_SETTINGS,
  OUTBOX_STORE,
  OUTBOX_STORE_SETTINGS,
  OutboxStore,
} from './delivery/outbox-store';
import { NotificationRecipientsController } from './recipients/notification-recipients.controller';
import { NotificationRecipientsRepository } from './recipients/notification-recipients.repository';
import { NotificationRecipientsService } from './recipients/notification-recipients.service';
import { NotificationRouter } from './router/notification-router';
import { AuditSummariesRepository } from './router/audit-summaries.repository';
import { RuleIndex } from './router/rule-index';
import {
  DEFAULT_NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
} from './router/router-settings';
import { ServerHealthFeed } from './router/server-health-feed';
import { SystemNotifications } from './router/system-notifications';
import { IntercomNotifications } from './router/intercom-notifications';
import { IntercomSnapshotsModule } from '../intercom/missed/intercom-snapshots.module';
import { NotificationRulesController } from './rules/notification-rules.controller';
import { NotificationRulesRepository } from './rules/notification-rules.repository';
import { NotificationRulesService } from './rules/notification-rules.service';
import { TelegramUpdatesHandler } from './recipients/telegram-updates.handler';
import { TelegramBotController } from './telegram/telegram-bot.controller';
import { TelegramBotRepository } from './telegram/telegram-bot.repository';
import { TELEGRAM_SECRET_CIPHER, TelegramBotService } from './telegram/telegram-bot.service';
import { TelegramBotState } from './telegram/telegram-bot-state';
import { DEFAULT_TELEGRAM_API_BASE, TELEGRAM_API_BASE } from './telegram/telegram-client';
import {
  DEFAULT_TELEGRAM_POLL_DELAYS,
  TELEGRAM_POLL_DELAYS,
  TELEGRAM_POLLING_ENABLED,
  TelegramPoller,
} from './telegram/telegram-poller';
import { TelegramTransport } from './telegram/telegram-transport';
import { MailSettingsController } from './mail/mail-settings.controller';
import { MailSettingsRepository } from './mail/mail-settings.repository';
import { MAIL_SECRET_CIPHER, MailSettingsService } from './mail/mail-settings.service';
import { MailState } from './mail/mail-state';
import { MailDigest } from './mail/mail-digest';
import { MailTransport } from './mail/mail-transport';
import { MissedEventsRepository } from './missed/missed-events.repository';
import { MissedEventsService } from './missed/missed-events.service';

// Рассылки (этап 5, ADR-0032). Шаг 159 — бот: настройки, клиент Bot API, состояние;
// шаг 160 — получатели и опрос бота (в тестах выключен: TELEGRAM_POLLING_ENABLED);
// шаг 162 — очередь доставки NotificationOutbox и транспорт Telegram (регистрируется сам).
// Шаг 163 — правила событий (справочник); шаг 164 — маршрутизатор NotificationRouter: строки терминала
// (journal.committed) и итоги датчика (passage.decided) → сообщения по правилам. Время сообщений — пояс сервера.
// Шаг 168 — системные триггеры SystemNotifications: «все двери», связь терминалов, блокировка входа,
// проблемы сервера (HealthService регистрируется в ServerHealthFeed — health зависит от рассылок, не наоборот).
// Шаг 166 — отчёты по расписанию: ReportDeliveryScheduler (в тестах выключен: REPORT_DELIVERY_SCHEDULER_ENABLED)
// строит отчёт и документ через ReportsModule и шлёт через ту же очередь; часы — ClockTrust устройств.
// Шаг 169 — почта: настройки SMTP, отправитель MailSender (nodemailer), состояние MailState (health);
// шаг 170 — получатели-адреса с кодом из письма, транспорт MailTransport (регистрируется в очереди сам),
// сводки MailDigest (по настройке правила; таймер — как у маршрутизатора).
// Шаг 184 — хранилище неотправленного OutboxStore (ADR-0035): копия ждущего дольше 3 с в БД, пачками раз в секунду;
// шаг 185 — очередь отдаёт ему ждущее (OUTBOX_STORE), на остановке дописывает, при запуске досылает сохранённое.
// Шаг 188 — состояние каналов и «Отправить сейчас» (NotificationChannelsController).
// Шаг 189 — накопленное для сводок FoldStore: строки пишутся в транзакции пачки OutboxStore (join).
// Шаг 218 — кнопка «Показать пропущенные» под сводкой «за время без связи»: список MissedEventsService
// пишет маршрутизатор, нажатие (callback_query) принимает TelegramUpdatesHandler.
// Шаг 180 — вызовы домофона IntercomNotifications: intercom.callStateChanged → правила; снимок пропущенного — IntercomSnapshotsModule.
// Очередь в тестах работает: она ничего не делает без сообщений, а ответы бота идут через неё.
// TelegramBotState экспортируется — health (telegram.unreachable, telegram.keyMismatch).
// Шифр — фабрикой от PIN_MASTER_KEY, как DEVICE_SECRET_CIPHER; адрес Bot API —
// провайдер, чтобы тесты подставили фейк.
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    PermissionsModule,
    AuditModule,
    // Маршрутизатор: кадры проходов и устройства, ФИО, зоны, поддеревья подразделений.
    DevicesModule,
    PersonasModule,
    TerritoriesModule,
    DepartmentsModule,
    // Отчёты по расписанию: отчёт, документ PDF, сохранённые наборы.
    ReportsModule,
    IntercomSnapshotsModule,
  ],
  controllers: [
    TelegramBotController,
    NotificationRecipientsController,
    NotificationRulesController,
    NotificationLogController,
    NotificationChannelsController,
    ReportDeliveriesController,
    MailSettingsController,
  ],
  providers: [
    TelegramBotRepository,
    NotificationRecipientsRepository,
    NotificationRecipientsService,
    NotificationRulesRepository,
    NotificationRulesService,
    TelegramUpdatesHandler,
    TelegramPoller,
    TelegramBotState,
    TelegramBotService,
    NotificationRecipientDirectory,
    { provide: RECIPIENT_DIRECTORY, useExisting: NotificationRecipientDirectory },
    { provide: OUTBOX_CLOCK, useValue: systemOutboxClock },
    NotificationOutbox,
    OutboxRepository,
    OutboxStore,
    { provide: OUTBOX_STORE, useExisting: OutboxStore },
    { provide: OUTBOX_STORE_SETTINGS, useValue: DEFAULT_OUTBOX_STORE_SETTINGS },
    FoldRepository,
    FoldStore,
    TelegramTransport,
    RuleIndex,
    NotificationRouter,
    MissedEventsRepository,
    MissedEventsService,
    AuditSummariesRepository,
    ServerHealthFeed,
    SystemNotifications,
    IntercomNotifications,
    { provide: NOTIFICATION_ROUTER_SETTINGS, useValue: DEFAULT_NOTIFICATION_ROUTER_SETTINGS },
    { provide: NOTIFICATION_TIME_ZONE, useFactory: () => Intl.DateTimeFormat().resolvedOptions().timeZone },
    {
      provide: TELEGRAM_SECRET_CIPHER,
      useFactory: (config: AppConfigService) => new MasterKeyCipher(config.pinMasterKey, 'telegram'),
      inject: [AppConfigService],
    },
    { provide: TELEGRAM_API_BASE, useValue: DEFAULT_TELEGRAM_API_BASE },
    {
      provide: TELEGRAM_POLLING_ENABLED,
      useFactory: (config: AppConfigService) => !config.isTest,
      inject: [AppConfigService],
    },
    { provide: TELEGRAM_POLL_DELAYS, useValue: DEFAULT_TELEGRAM_POLL_DELAYS },
    MailSettingsRepository,
    MailState,
    MailSettingsService,
    MailTransport,
    MailDigest,
    {
      provide: MAIL_SECRET_CIPHER,
      useFactory: (config: AppConfigService) => new MasterKeyCipher(config.pinMasterKey, 'mail'),
      inject: [AppConfigService],
    },
    ReportDeliveriesRepository,
    ReportDeliveriesService,
    ReportDeliveryScheduler,
    {
      provide: REPORT_DELIVERY_SCHEDULER_ENABLED,
      useFactory: (config: AppConfigService) => !config.isTest,
      inject: [AppConfigService],
    },
  ],
  exports: [TelegramBotService, TelegramBotState, MailState, NotificationOutbox, ServerHealthFeed],
})
export class NotificationsModule {}
