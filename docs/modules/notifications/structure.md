# Модуль notifications — структура кода

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Структура

```
notifications/
  notifications.module.ts      сборка; провайдеры TELEGRAM_SECRET_CIPHER и TELEGRAM_API_BASE
  telegram/
    telegram-client.ts         TelegramClient — Bot API без библиотек
    telegram-api-error.ts      TelegramApiError: kind api | network | timeout, code, retryAfterSeconds, migrateToChatId
    telegram-types.ts          формат Bot API, который читает сервер (snake_case, как у Telegram)
    telegram-bot-state.ts      TelegramBotState — состояние в памяти: статус, health
    telegram-bot.repository.ts строка telegram_bot (id = 1)
    telegram-bot.service.ts    настройки, проверка getMe, clientFor(row) для следующих шагов
    telegram-bot.controller.ts /api/telegram/bot
    telegram-poller.ts         TelegramPoller — long polling getUpdates, пока бот включён
    html.ts                    TelegramHtml, tgHtml, renderTelegram — безопасный HTML Telegram
    telegram-transport.ts      TelegramTransport — транспорт очереди: темп, деление, ответы → классы ошибок
  mail/
    mail-sender.ts             MailSender — nodemailer: пул SMTP, заголовки автоматического письма
    classify-smtp-error.ts     classifySmtpError — ошибка SMTP → класс очереди (чистая функция)
    mail-state.ts              MailState — состояние почты в памяти: статус, health
    private-host.ts            isPrivateMailHost — разрешена ли почта без шифрования
    mail-settings.repository.ts  строка mail_settings (id = 1)
    mail-settings.service.ts   настройки, проверка входа, проверочное письмо, activeSender(), messagesPerHour()
    mail-settings.controller.ts  /api/mail/settings
    mail-render.ts             EmailHtml, emailHtml, renderEmail — сообщение очереди → тема, HTML, текст
    mail-transport.ts          MailTransport — транспорт очереди: письмо каждому, темп, лимит в час
    mail-digest.ts             MailDigest — сводки по почте по настройке правила, накопленное — в БД
    mail-digest-layout.ts      mailDigestLayout — таблица письма-сводки; ею же OutboxStore собирает письмо после перезапуска
  delivery/
    notification-outbox.ts     NotificationOutbox — одна очередь в памяти для всех каналов
    delivery-types.ts          OutgoingNotification, NotificationTransport, DeliveryError, RecipientDirectory
    notification-recipient-directory.ts  кэш получателей для очереди, отметка «получатель потерян»
    notification-log.controller.ts       /api/notifications/log
    notification-channels.controller.ts  /api/notifications/channels — состояние каналов, «Отправить сейчас»
    outbox-clock.ts            OutboxClock — время очереди (тесты — виртуальные часы)
    fold-store.ts              FoldStore — накопленное для сводок в БД; пишется в транзакции пачки OutboxStore
    fold.repository.ts         таблица notification_fold_items
    outbox-store.ts            OutboxStore — копия ждущего в БД: запись с отсрочкой, пачками
    outbox.repository.ts       таблицы notification_outbox, строки текста, документы
  missed/
    missed-events.service.ts   MissedEventsService — список под кнопкой «Показать пропущенные» и досылка по нажатию
    missed-events.repository.ts  таблица notification_missed_events, события терминала по ключу
    missed-events-button.ts    кнопка и разбор её callback_data
  recipients/
    bot-reply.ts               ответ бота в чат — сообщение очереди
    notification-recipients.repository.ts  таблица notification_recipients (все каналы)
    notification-recipients.service.ts     общие операции и подключение Telegram
    notification-recipients.controller.ts  /api/notification-recipients
    telegram-updates.handler.ts            TelegramUpdatesHandler — /start, /stop, /help, my_chat_member, миграция чата
    telegram-link-code.ts                  одноразовый код подключения: генерация, SHA-256, ссылка t.me
  rules/
    notification-rules.repository.ts       notification_rules и таблицы связей
    notification-rules.service.ts          справочник правил, подмножество прав на триггеры
    notification-rules.controller.ts       /api/notification-rules
  router/
    notification-router.ts       NotificationRouter — подписка на journal.committed и passage.decided, пакет раз в 500 мс
    rule-index.ts                RuleIndex — скомпилированные правила и устройства в памяти
    classify-terminal-event.ts   строка терминала → триггеры-кандидаты (чистая функция)
    format-notification.ts       триггер + данные → NotificationContent (чистая функция)
    burst-folder.ts              BurstFolder — сводка при всплеске (чистая функция + состояние)
    router-settings.ts           NOTIFICATION_ROUTER_SETTINGS, NOTIFICATION_TIME_ZONE
    system-notifications.ts      SystemNotifications — системные триггеры: «все двери», связь, входы, сервер
    server-health-feed.ts        ServerHealthFeed — проблемы health без HTTP (регистрируется HealthService)
    audit-summaries.repository.ts  готовые summary записей журнала по ключам из audit.committed
  deliveries/
    report-deliveries.repository.ts  report_deliveries и таблицы дней и получателей; deliverySchedule(row)
    report-deliveries.service.ts     справочник рассылок отчётов, «Отправить сейчас»
    report-deliveries.controller.ts  /api/report-deliveries
    report-delivery-scheduler.ts     ReportDeliveryScheduler — тик 30 с, очередь запусков, построение и отправка
shared/src/messages/notifications.ts NOTIFICATION_MESSAGES — тексты рассылок, общие для каналов
shared/src/notifications/content.ts  NotificationContent — сообщение без разметки канала
shared/src/notifications/delivery.ts DeliveryRecord, DeliveryStats — журнал отправки
shared/src/notifications/delivery-schedule.ts  nextRun, dueRun — когда запускать отчёт по расписанию
shared/src/notifications/report-summary.ts   summarizeReport — сводка отчёта для подписи
shared/src/schemas/report-delivery.ts  saveReportDeliverySchema, ReportDeliveryItem
shared/src/schemas/mail.ts          saveMailSettingsSchema, sendTestMailSchema, MailSettingsView
shared/src/notifications/format.ts   terminalNotificationText, formatNotificationPreview — текст сообщения, общий для сервера и редактора
shared/src/notifications/triggers.ts NOTIFICATION_TRIGGERS — закрытый каталог триггеров правил
shared/src/schemas/notification-rule.ts  saveNotificationRuleSchema, NotificationRuleItem
shared/src/schemas/notification-recipient.ts  схемы и NotificationRecipientItem
common/crypto/master-key-cipher.ts   MasterKeyCipher — общий шифр секретов от PIN_MASTER_KEY
testing/fake-telegram.ts             фейковый Telegram для тестов
testing/fake-smtp.ts                 фейковый SMTP-сервер и parseRawMail для тестов
testing/virtual-clock.ts             VirtualClock — виртуальные часы очереди для тестов
```
