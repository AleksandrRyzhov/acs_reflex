# Рассылки: notifications

`packages/server/src/modules/notifications/` · Решения — [ADR-0032](../adr/0032-telegram-notifications.md) (Telegram)
и [ADR-0034](../adr/0034-email-notifications.md) (почта), план — [stage5-notifications.md](../plan/stage5-notifications.md).

## Назначение

Сервер сам сообщает о важном в Telegram (а с шагов 169–171 — почтой): события по правилам и отчёты по расписанию.
Входящих портов нет: Bot API вызывается встроенным `fetch`, обновления — long polling (ADR-0032, п. 1).

Что уже есть: настройки бота, клиент Bot API, состояние бота и проблемы health (шаг 159); получатели и опрос бота
(шаг 160); экран «Рассылки» — вкладки «Получатели» и «Бот», окно подключения с QR-кодом (шаг 161,
[client.md](client.md#раздел-рассылки-шаги-161-165)); очередь доставки и транспорт Telegram, журнал отправки (шаг 162).
Справочник правил событий и каталог триггеров (шаг 163); маршрутизатор — срабатывание правил по событиям терминала
(шаг 164); вкладка «Правила», редактор правила с предпросмотром и «Отправить тест» (шаг 165,
[client.md](client.md#раздел-рассылки-шаги-161-165)). Отчёты по расписанию — справочник и планировщик (шаг 166); вкладки «Отчёты по расписанию» и «Журнал отправки», проверка связи с получателем из меню (шаг 167). [Системные триггеры](#системные-триггеры) — «все двери», связь терминалов, блокировка входа, проблемы сервера; шаблоны правил на вкладке «Правила» (шаг 168). [Почта](#почта-настройки-smtp): настройки SMTP, проверка входа, проверочное письмо, фейковый SMTP (шаг 169);
[получатели-адреса с кодом, письма и сводки](#почта-письма-и-сводки) (шаг 170); вкладка «Почта», получатели-адреса, режим писем в правиле, канал в журнале — шаг 171 ([client.md](client.md#почта-шаг-171)).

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
    mail-render.ts             EmailHtml, emailHtml, renderEmail — сообщение очереди → тема, HTML, текст (шаг 170)
    mail-transport.ts          MailTransport — транспорт очереди: письмо каждому, темп, лимит в час (шаг 170)
    mail-digest.ts             MailDigest — сводки по почте по настройке правила (шаг 170), накопленное — в БД (шаг 190)
    mail-digest-layout.ts      mailDigestLayout — таблица письма-сводки; ею же OutboxStore собирает письмо после перезапуска
  delivery/
    notification-outbox.ts     NotificationOutbox — одна очередь в памяти для всех каналов
    delivery-types.ts          OutgoingNotification, NotificationTransport, DeliveryError, RecipientDirectory
    notification-recipient-directory.ts  кэш получателей для очереди, отметка «получатель потерян»
    notification-log.controller.ts       /api/notifications/log
    notification-channels.controller.ts  /api/notifications/channels — состояние каналов, «Отправить сейчас» (шаг 188)
    outbox-clock.ts            OutboxClock — время очереди (тесты — виртуальные часы)
    fold-store.ts              FoldStore — накопленное для сводок в БД; пишется в транзакции пачки OutboxStore (шаг 189)
    fold.repository.ts         таблица notification_fold_items (шаг 189)
    outbox-store.ts            OutboxStore — копия ждущего в БД: запись с отсрочкой, пачками (шаг 184)
    outbox.repository.ts       таблицы notification_outbox, строки текста, документы (шаг 183)
  missed/
    missed-events.service.ts   MissedEventsService — список под кнопкой «Показать пропущенные» и досылка по нажатию (шаг 218)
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
    system-notifications.ts      SystemNotifications — системные триггеры: «все двери», связь, входы, сервер (шаг 168)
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

## Безопасность токена

- **Токен — секрет** (ADR-0032, п. 2): в `telegram_bot.token_*` шифром AES-256-GCM. `MasterKeyCipher(PIN_MASTER_KEY,
  'telegram')`: ключ — HKDF `reflex/telegram/v1`, отпечаток ключа — отдельным `info` (`reflex/telegram/key-id/v1`), AAD —
  `telegram-bot` + отпечаток. Адрес прокси (в нём бывает пароль) — так же, в `proxy_*`. CHECK: четыре колонки шифра —
  все или ни одной, для токена и прокси отдельно; включённый бот — только с токеном; строка одна (`id = 1`).
- `MasterKeyCipher` — образец `DeviceSecretCipher` с назначением параметром. `DeviceSecretCipher` не тронут: у него
  свои строки HKDF, смена сломала бы пароли устройств. Чужой отпечаток при расшифровке — `MasterKeyCipherError` с кодом
  `keyMismatch` (а не «bad decrypt»); испорченные байты или чужой AAD — `corrupted`.
- **Токен стоит в пути URL** Bot API, а ошибка `fetch` Bun цитирует URL («Unable to connect… http://…/bot<токен>/getMe»).
  Поэтому `TelegramClient` исходную ошибку не логирует и не кладёт в `cause`: `TelegramApiError` несёт только метод,
  вид и код, в лог (с ограничением частоты, `ThrottledLog`) — `Telegram sendMessage: api 403`. Токен — в `#private`-поле
  клиента. Тексты сообщений и ответы не логируются (там ФИО).
- API отдаёт только признаки: `configured`, `proxyConfigured`, имя бота. Аудит `telegram.botSaved` — «бот включён,
  токен заменён, через прокси», без значений.
- Сменили `PIN_MASTER_KEY` (база восстановлена без `.env`) — статус `keyMismatch`, проблема health
  `telegram.keyMismatch`; токен вводится заново.

## Клиент Bot API

`new TelegramClient({ token, proxyUrl }, { baseUrl, onOutcome? })`: `getMe`, `getUpdates(offset, timeout, signal)`,
`sendMessage(chatId: bigint, html: TelegramHtml, { disablePreview, plain, button })`, `sendPhoto`, `sendDocument` (файлы —
`FormData` с `Blob`); `answerCallbackQuery(id, text?)` и `removeInlineKeyboard(chatId, messageId)` — нажатие
инлайн-кнопки (шаг 218). `button` — одна кнопка `{ text, callback_data }` под текстом. Тексты — только `TelegramHtml` (шаг 162): строку с неэкранированным именем передать нельзя.
`plain` — без разметки: теги вырезаны, `parse_mode` не передаётся. В multipart-форме перевод строки уходит как CRLF
(стандарт `FormData`) — Telegram понимает оба.

- `POST ${base}/bot${token}/${method}`, JSON; прокси — опция `proxy` у `fetch` Bun. `chat_id` уходит строкой: id чата
  хранится `bigint`, а `JSON.stringify` его не принимает.
- Таймауты: 15 с; `getUpdates` — `timeout + 10` с. Отмена вызывающим (`signal`) не считается ошибкой бота.
- Ответ `{ ok: false, error_code, description, parameters }` → `TelegramApiError('api', error_code)` с
  `retryAfterSeconds` (429) и `migrateToChatId` (группа стала супергруппой). Ответ не в формате Bot API (страница
  прокси) — `api` с HTTP-кодом. Нет ответа — `network`, не успел — `timeout`.
- `onOutcome` — исход каждого вызова для `TelegramBotState`. Клиент сохранённого бота даёт
  `TelegramBotService.clientFor(row)`; проверка нового токена идёт клиентом **без** `onOutcome` — чужой токен не
  портит статус работающего бота. `activeClient()` — клиент, только если бот ещё и включён (ответы в чат).
- `TELEGRAM_API_BASE` — DI-токен адреса Bot API (по умолчанию `https://api.telegram.org`), тесты подставляют фейк.

## Состояние бота

`TelegramBotState` — в памяти, на SD ничего не пишется:

| `status` | Когда |
|---|---|
| `off` | токена нет или бот выключен |
| `keyMismatch` | токен или прокси зашифрованы другим `PIN_MASTER_KEY` (важнее «выключен») |
| `error` | последний вызов Bot API не удался; `lastErrorCode` — код Telegram (`401`, `429`…), `network` или `timeout` |
| `ok` | последний вызов удался (или вызовов с запуска ещё не было) |

`lastOkAt` — последний удачный вызов с запуска. Health ([devices](devices.md#health)): `telegram.unreachable` — бот
включён, а успешного вызова нет 15 минут с первой неудачи подряд (ADR-0032, п. 10); `telegram.keyMismatch`. Без имён и
токенов.

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/telegram/bot` | `notifications.view` | — | `TelegramBotView` |
| `PUT /api/telegram/bot` | `notifications.manage` | `saveTelegramBotSchema` | `TelegramBotView` |
| `POST /api/telegram/bot/check` | `notifications.manage` | — | `TelegramBotView` — `getMe` сейчас |

- `TelegramBotView`: `configured`, `enabled`, `botUsername`, `proxyConfigured`, `status`, `lastErrorCode`, `lastOkAt`,
  `delivery` — `{ sent, failed, dropped, queued }` канала Telegram с запуска сервера (шаг 162). **Ни токена, ни прокси.**
- `saveTelegramBotSchema`: `token?` — только если меняется (`^\d{6,12}:[A-Za-z0-9_-]{30,64}$`); `proxyUrl?` — не передан:
  прежний, `null`: убрать, строка: `http://` или `https://` URL (логин и пароль допустимы), иначе `fieldErrors.proxyUrl`;
  `enabled`. Включить без токена — `telegram.tokenRequired` (`fieldErrors.token`).
- Новый токен проверяется `getMe` **до** транзакции (через прокси, который будет действовать): отказ Telegram
  (401/403/404) — 400 `telegram.tokenRejected` (`fieldErrors.token`), нет связи или другой отказ — 502
  `telegram.unreachable`. Сохраняются `bot_id` и `bot_username`.
- **Смена бота** (новый `bot_id` отличается от сохранённого): в той же транзакции все получатели Telegram с чатом →
  `unlinked`, `chat_id = NULL` (чужой бот не может писать в чаты, которые его не запускали — ADR-0032, «Последствия»);
  аудит одной записью `notificationRecipient.botReplaced` с числом в `affectedCount`. Получатели в `pendingLink` не
  трогаются: их ссылка ведёт на прежнего бота и истечёт сама.
- После сохранения опрос бота перезапускается (`TelegramBotService.onSaved`).
- `check`: неудача — не ошибка запроса, а `status: 'error'` в ответе. Бота переименовали в @BotFather — новое имя
  записывается без аудита.
- Аудит `telegram.botSaved` (право `notifications.view`), SSE — `telegram.*`; ключ клиента — шаг 161.
- Ограниченный режим лицензии: `PUT` и `check` — 403 `license.restricted` (`@AllowInRestrictedMode` не ставится);
  чтение открыто. Рассылка в нём работает (ADR-0032, п. 9) — с шага 162.

## Фейковый Telegram

`startFakeTelegram()` (`testing/fake-telegram.ts`) — `Bun.serve` на порту 0, образец — `startFakeIsapiDevice`. Тест
поднимает свой и останавливает в `afterAll`:

```ts
const fake = await startFakeTelegram();
const token = fakeBotToken(800200300);          // токен нужной формы
fake.registerBot(token, { username: 'reflex_object_bot' });
const e2e = await createE2eApp('x', {
  override: (b) => b.overrideProvider(TELEGRAM_API_BASE).useValue(fake.baseUrl),
});
```

- Токен — из пути; незарегистрированный — 401 Unauthorized.
- `getMe`; `getUpdates` выдаёт очередь `fake.pushUpdate(update)` и держит запрос до `timeout`, пока очередь пуста;
  `offset` подтверждает всё до него.
- `sendMessage`, `sendPhoto`, `sendDocument` — в `fake.sent` (метод, чат, текст или подпись, `parse_mode`, файл,
  инлайн-кнопка); все запросы — в `fake.calls`. `answerCallbackQuery` — в `fake.answers`, `editMessageReplyMarkup` —
  в `fake.edits` (сколько кнопок осталось). Нажатие кнопки — `pushUpdate({ callback_query: … })`.
- `fake.failNext(fault, method?)`: `{ code: 429, retryAfter: 2 }`, `{ code: 403 }`, `{ code: 400 }` (chat not found),
  `{ code: 400, migrateToChatId }`, `{ code: 409 }`, `'drop'` — обрыв соединения без ответа.
- `fake.pendingFaults` — сколько отказов ещё не случилось (тест опроса ждёт, пока обрыв произойдёт).

## Почта: настройки SMTP

Шаг 169 ([ADR-0034](../adr/0034-email-notifications.md), п. 3, 4, 8, 9) — устроено как бот. Писем получателям ещё
нет (шаг 170): есть настройки, проверка входа, отправитель и проверочное письмо.

### Безопасность пароля

- Пароль ящика — в `mail_settings.password_*`, `MasterKeyCipher(PIN_MASTER_KEY, 'mail')`, AAD `mail-settings`.
  Наружу — только `passwordSet`; аудит `mail.settingsSaved` — «почта включена, сервер smtp.yandex.ru:465,
  отправитель …, пароль заменён», без пароля. Чужой `password_key_id` — статус `keyMismatch`, health
  `mail.keyMismatch`, пароль вводится заново.
- Журнал nodemailer выключен (`logger: false`, `debug: false`): ни писем, ни пароля в логе. Текст ответа SMTP-сервера
  не логируется и не попадает в ошибки API (там бывают адреса) — в лог только `SMTP send failed: rejected 550`.
- `security: 'none'` — только сервер в частной сети, на этом компьютере или link-local (`private-host.ts`: 10/8,
  172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7, fe80::/10). Имя узла разрешается через DNS — частными
  должны быть все адреса. Иначе 400 `mail.insecureNotAllowed` (`fieldErrors.security`) — до подключения: пароль не
  уходит по сети открытым текстом.
- Проверка сертификата отключается только галочкой `allowSelfSigned`; TLS не ниже 1.2.

### Отправитель — `MailSender`

`new MailSender(config, { onOutcome? })`: `verify()` — вход без отправки, `send(message)` → `{ messageId }`,
`close()`. Транспорт nodemailer — пул из 2 соединений, `secure` при `tls`, `requireTLS` при `starttls`, таймауты
10/10/30 с. Каждое письмо: `From: "<from_name>" <from_address>` (имя — RFC 2047), `Auto-Submitted: auto-generated`,
`X-Auto-Response-Suppress: All`, `Message-ID` — `<uuid@домен from_address>`, `Date` — nodemailer. Вложения —
`{ filename, contentType, content, cid? }`.

`MailSettingsService` держит одного отправителя текущих настроек (`activeSender()` — для шага 170; `null`, если почта
выключена или пароль под чужим ключом) и пересоздаёт его после каждого сохранения (прежний пул — `close()`). Новые
параметры проверяет отдельный отправитель без `onOutcome` — чужие параметры не портят статус работающей почты.

### Классы ошибок — `classifySmtpError`

Чистая функция: ошибка nodemailer → `DeliveryError` очереди (шаг 162); используется транспортом почты шага 170. Шаг 186
(ADR-0035, п. 6): беда сервера — `channelUnavailable` (пауза всего канала), беда одного адреса — `temporary`.

| Ответ SMTP | Класс | Код журнала |
|---|---|---|
| сеть, DNS, обрыв; таймаут | `channelUnavailable` | `network`; `timeout` |
| 421 | `channelUnavailable` | `421` |
| 450, 451, 452, прочие 4xx | `temporary` | код ответа |
| 530, 534, 535; `EAUTH` без ответа | `channelUnavailable` + статус `error`, health `mail.authFailed` | код ответа; `auth` |
| сертификат не принят | `channelUnavailable` + статус `error` | `certificate` |
| 550, 551, 553 и «user unknown» в 5xx — на `RCPT TO` | `recipientGone('blocked')` | код ответа |
| 550, 551, 553 на `MAIL FROM` или после `DATA` | `rejected` — не принят отправитель или письмо, а не адрес | код ответа |
| 552, прочие 5xx | `rejected` | код ответа |

### Состояние — `MailState`

Как `TelegramBotState`, в памяти: `off` (нет настроек или выключена), `keyMismatch`, `error` (`lastErrorCode` — код
ответа, `network`, `timeout`, `certificate`), `ok`. Health: `mail.unreachable` — почта включена, а удачной проверки или
отправки нет 30 минут с первой неудачи подряд (отказ входа сюда не входит — он отдельно); `mail.authFailed` — последнее
обращение получило отказ входа; `mail.keyMismatch`. Проблемы почты в рассылке «проблемы сервера» уходят только в
Telegram (`PROBLEM_CHANNEL`).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/mail/settings` | `notifications.view` | — | `MailSettingsView` |
| `PUT /api/mail/settings` | `notifications.manage` | `saveMailSettingsSchema` | `MailSettingsView` |
| `POST /api/mail/settings/check` | `notifications.manage` | — | `MailSettingsView` — вход на SMTP сейчас |
| `POST /api/mail/settings/test` | `notifications.manage` | `{ to }` | 202 — проверочное письмо отправлено |

- `MailSettingsView`: `configured`, `enabled`, `host`, `port`, `security`, `allowSelfSigned`, `username`,
  `passwordSet`, `fromAddress`, `fromName`, `maxPerHour`, `status`, `lastErrorCode`, `lastOkAt`. Пока настроек нет —
  `configured: false` и значения формы по умолчанию (587, `starttls`, «СКУД «Рефлекс»», 100 в час). **Без пароля.**
- `saveMailSettingsSchema`: `host` (имя или IP), `port`, `security`, `allowSelfSigned`, `username?` (пусто — вход без
  пароля, сохранённый пароль удаляется), `password?` — только если меняется, `fromAddress`, `fromName` (1–100, одной
  строкой), `maxPerHour` (1–3600), `enabled`.
- **Включённые** параметры проверяются `verify()` до транзакции: отказ входа — 400 `mail.authFailed`
  (`fieldErrors.password`), нет связи — 502 `mail.unreachable` (`fieldErrors.host`), сертификат — 502
  `mail.certificateRejected` (`fieldErrors.allowSelfSigned`, с подсказкой про галочку). Пароля нет (или он под чужим
  ключом) — 400 `mail.passwordRequired`. **Выключенная** почта сохраняется без входа: выключить её можно и при
  недоступном сервере.
- `check`: неудача — не ошибка запроса, а `status: 'error'` в ответе.
- `test`: письмо «Проверка почты СКУД «Рефлекс»» на любой адрес — мимо получателей, тем же отправителем. Синхронно:
  ответ 202 — сервер принял письмо; отказ — ошибка с причиной (`mail.authFailed`, `mail.unreachable`,
  `mail.recipientRejected` с `fieldErrors.to`, `mail.sendFailed` с кодом). Почта выключена — 409 `mail.notConfigured`.
  Не больше 5 попыток в час, дошедших до SMTP (память процесса) — 429 `mail.testTooOften`. Аудит `mail.testSent` с
  адресом — после удачной отправки.
- SSE: `mail.settingsSaved`, `mail.testSent` → ключ `notifications.mail`.
- Ограниченный режим лицензии: `PUT`, `check`, `test` — 403 `license.restricted`; чтение открыто.

### Фейковый SMTP

`startFakeSmtp()` (`testing/fake-smtp.ts`) — `Bun.listen` на порту 0, без TLS (STARTTLS не объявляет). В тестах
настройки — `host: '127.0.0.1'`, `port: fake.port`, `security: 'none'`; провайдеры подменять не нужно.

- `EHLO`/`HELO`, `AUTH PLAIN` и `LOGIN`, `MAIL FROM`, `RCPT TO`, `DATA`, `RSET`, `NOOP`, `QUIT`.
- `fake.setCredentials(логин, пароль)` — чужая пара получает 535; без вызова принимается любая.
- `fake.messages` — конверт (`from`, `to`, `user`) и сырое тело; `fake.commands` — команды по порядку.
- `fake.failNext('RCPT', 550)`, `failNext('AUTH', 535)`, `failNext('DATA', 451)`, `failNext('EHLO', 'drop')` —
  обрыв соединения без ответа.
- `parseRawMail(raw)` — заголовки, тема (RFC 2047), части `text/plain` и `text/html`, вложения (имя, тип, размер,
  `cid`).

## Почта: письма и сводки

Шаг 170; ADR-0034, п. 2, 6–9. Получатели-адреса — [в «Получателях»](#жизненный-цикл-получателя-почты), транспорт —
[в «Очереди доставки»](#транспорт-почты).

### Письмо — `renderEmail`

`renderEmail(content, extras) → { subject, html, text }` (`mail/mail-render.ts`):

- **тема**: событие — `${icon} ${title}` («🔹 Сидорова Анна прошла»); сводка — «Рефлекс: 23 события, 14:00–14:05»;
  отчёт по расписанию (`source.kind = 'delivery'`) — «Отчёт «Не пришли сегодня» — 13.10.2026»; код — «Код
  подтверждения: 123 456»;
- **HTML** — таблица до 600 px со встроенными стилями, системные шрифты; в `<head>` — только `@media
  (prefers-color-scheme: dark)` (классы `rx-*` для клиентов, которые его понимают); без внешних картинок, скриптов,
  счётчиков и ссылок на сервер объекта. Кадр — `<img src="cid:frame">` с вложением `frame.jpg`; отчёт — PDF
  вложением (имя — как при скачивании), «Документ во вложении», «Проверить подлинность: XXXX-…» и «Адрес проверки: …»
  (только при `PUBLIC_BASE_URL`: Origin запроса у плановой рассылки нет). Подвал — «Автоматическое письмо СКУД
  «Рефлекс». Изменить рассылку может администратор системы»;
- **text** — то же простым текстом (клиенты без HTML, фильтры спама);
- `emailHtml` — шаблонная функция по образцу `tgHtml`: экранирует каждую подстановку (`& < > " '`), `EmailHtml`
  брендирован `#private`-полем. Тексты — `NOTIFICATION_MESSAGES.mail`.

### Сводки по почте — `MailDigest`

- Маршрутизатор (строки терминала) и системные триггеры отдают сообщение получателю-почте в `MailDigest.route`: у
  правила `email_mode = 'digest'` и триггер не из «всегда сразу» (`EMAIL_ALWAYS_IMMEDIATE_TRIGGERS` — `emergency`, с
  этапа 6 — вызов домофона) — в сводку; иначе — сразу в очередь, каждое событие отдельным письмом.
- Сводка копится по паре (правило, получатель) и уходит одним письмом, когда с **первой** записи прошло
  `email_digest_minutes` (таймер — `tickMs` маршрутизатора; тест зовёт `tick(now)`). Письмо — таблица «время — событие —
  дверь — направление», до 200 строк и «и ещё N»; кадры не вкладываются, только отметка «есть кадр в журнале» (файл
  ищется при отправке сводки). Сводка — `normal`, источник — правило.
- **Переживает перезапуск** (шаг 190, ADR-0035, п. 9): каждое событие сводки — строка `notification_fold_items`
  (`kind = 'digest'`: название события, значок, дверь, направление, ключ кадра; `due_at` — срок корзины, у строк одной
  корзины один), пишется `FoldStore` пачкой раз в секунду. Пишутся **все** события, а не только первые 200: по ним
  после перезапуска считаются число и период. Остановка сводки **не отправляет** — они остаются в БД. Запуск
  (`onApplicationBootstrap`): `loadPending('digest')` — строки обратно в корзины с прежним сроком (прошедший уходит на
  первом тике); правило — по индексу, выключенное — имя из `notification_rules` (сводка уходит: события были, пока оно
  было включено); удалённое правило или получатель унесли строки каскадом.
- **Письмо-сводка — сообщение очереди** с `mail.kind = 'digest'` и `digestItemIds`: `isPersistable` его пропускает,
  копия пишется как обычное сообщение, а строки сводки **привязываются** к ней (`FoldStore.consume(ids, id)`,
  `outbox_id`), а не копируются. После перезапуска `OutboxStore.loadPending` собирает `mail` из привязанных строк
  (`mailDigestLayout` — та же функция, что у `MailDigest`): правило — `source.label`, число и период — по всем строкам,
  таблица — первые 200 по времени события, «есть кадр» — проверяется заново. Письмо ушло — копия удалена, строки —
  каскадом. Очередь письмо не приняла (остановка) — строки не трогаются и вернутся в корзину после запуска.
- Сводка «за время без связи» (старше 6 ч) и всплеск Telegram (`BurstFolder`) — свои механизмы маршрутизатора;
  почту всплеск не касается.

## Получатели

Общая таблица всех каналов `notification_recipients` (ADR-0034, п. 1): правила (шаг 163) и рассылки отчётов (шаг 166)
ссылаются на получателя, не зная канала. Колонки канала необязательные, «какое поле у какого канала» держит CHECK
(`notification_recipients_telegram_*`): у Telegram задан `telegram_kind` (`private`/`group`), код есть ровно в
`pendingLink`, чата нет ровно в `unlinked` и `pendingLink`. Unique — `name`, `chat_id`, `link_code_hash`. Почта
(шаг 170, `notification_recipients_email_*`): адрес задан, колонок Telegram нет, статусы `pendingCode` / `active` /
`blocked`, хэш кода есть ровно в `pendingCode`; частичный unique `lower(email)` — один адрес у одного получателя.

### Жизненный цикл получателя-почты

```mermaid
stateDiagram-v2
  [*] --> pendingCode: создание (письмо с кодом)
  pendingCode --> active: верный код
  pendingCode --> pendingCode: новый код / смена адреса
  active --> pendingCode: смена адреса
  active --> blocked: 550/551/553 на RCPT TO
  blocked --> pendingCode: новый код / смена адреса
```

- Код — 6 цифр (`randomInt`), в БД — `sha256(id + ':' + код)` hex; срок 30 мин; **5 попыток**: неверный — 400
  `notificationRecipient.codeInvalid` (`fieldErrors.code`, «осталось попыток: N»); пятая неверная, истёкший срок,
  кончившиеся попытки — 400 `notificationRecipient.codeExpired` («отправьте новый код»). Сравнение — `timingSafeEqual`.
  Неверная попытка — один `UPDATE … attempts + 1` с условием на тот же хэш, без аудита.
- Новый код — не чаще раза в минуту и 10 писем в сутки на получателя (счётчик в памяти; создание и смена адреса тоже
  считаются) — 429 `notificationRecipient.codeTooOften`. Смена адреса проверяет только суточный лимит: исправить опечатку
  сразу после создания можно.
- Письмо с кодом — **системное**: `directEmail` в очереди (в обход «только активным»), приоритет `alarm`; тема «Код
  подтверждения: 123 456», в теле — кто и зачем запросил и код крупно. В журнале отправки — заголовок «Код
  подтверждения адреса» без кода.
- Почта выключена или не настроена — 409 `mail.notConfigured`; адрес уже у другого получателя (регистр не важен) —
  409 `notificationRecipient.emailTaken` (`fieldErrors.email`, `params.recipientId`).

### Жизненный цикл получателя Telegram

```mermaid
stateDiagram-v2
  [*] --> pendingLink: создание (код и ссылка)
  pendingLink --> pendingConfirm: /start с кодом (аудит linked)
  pendingLink --> pendingLink: новая ссылка
  pendingConfirm --> active: подтверждение (в чат «Чат подключён»)
  pendingConfirm --> unlinked: отклонение (в чат «Подключение отклонено»)
  pendingConfirm --> blocked: бот заблокирован (lost)
  pendingConfirm --> left: бот исключён из группы (lost)
  active --> left: /stop или исключение из группы (lost)
  active --> blocked: бот заблокирован (lost)
  unlinked --> pendingLink: новая ссылка
  active --> pendingLink: новая ссылка (чат отвязан)
  blocked --> pendingLink: новая ссылка
  left --> pendingLink: новая ссылка
  active --> unlinked: смена бота
  blocked --> unlinked: смена бота
  left --> unlinked: смена бота
```

- **Код подключения** — 20 знаков base32 Крокфорда из 100 случайных бит (`randomBytes`), в БД — SHA-256 hex, срок —
  15 минут. Открытый код отдаётся **только** в ответе создания и перевыпуска, вместе со ссылкой: личный чат —
  `https://t.me/<бот>?start=<код>`, группа — `?startgroup=<код>`. Нет `bot_username` — `telegram.botNotConfigured` (409).
- Истёкший код статус не меняет: получатель остаётся `pendingLink` с `codeExpiresAt` в прошлом — нужна новая ссылка.
- Вид чата при подключении берётся из чата, приславшего код (`private` / `group` и `supergroup` → `group`), а не из
  выбора при создании. Имя для подтверждения: у личного — имя и фамилия человека, у группы — её название; @username —
  того, кто прислал код (по нему администратор узнаёт человека и в группе).
- Отправка без подтверждения невозможна: перехваченная ссылка не даёт рассылку чужому (ADR-0032, п. 3).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/notification-recipients` | `notifications.view` | — | `NotificationRecipientItem[]` по имени |
| `PUT /api/notification-recipients/:id` | `notifications.manage` | `{ name, userId? }` | `NotificationRecipientItem` |
| `DELETE /api/notification-recipients/:id` | `notifications.manage` | — | 204 |
| `POST /api/notification-recipients/telegram` | `notifications.manage` | `{ name, kind, userId? }` | 201 `{ recipient, link: { url, expiresAt } }` |
| `POST /api/notification-recipients/:id/telegram-link` | `notifications.manage` | — | `{ recipient, link }` — новый код; чат (если был) отвязывается |
| `POST /api/notification-recipients/:id/telegram-confirm` | `notifications.manage` | — | `NotificationRecipientItem` (`pendingConfirm` → `active`) |
| `POST /api/notification-recipients/:id/telegram-reject` | `notifications.manage` | — | `NotificationRecipientItem` (`pendingConfirm` → `unlinked`) |
| `POST /api/notification-recipients/email` | `notifications.manage` | `{ name, email, userId? }` | 201 `NotificationRecipientItem` (`pendingCode`, письмо с кодом в очереди) |
| `POST /api/notification-recipients/:id/email-code` | `notifications.manage` | — | 202 — новый код, прежний недействителен (из `pendingCode` и `blocked`) |
| `POST /api/notification-recipients/:id/email-verify` | `notifications.manage` | `{ code }` (пробелы допустимы) | `NotificationRecipientItem` (`active`) |
| `PUT /api/notification-recipients/:id/email` | `notifications.manage` | `{ email }` | `NotificationRecipientItem` — новый адрес → `pendingCode` + письмо; тот же адрес — без изменений |
| `POST /api/notification-recipients/:id/test` | `notifications.manage` | — | 202 — «Проверка связи с СКУД «Рефлекс»» через очередь (шаг 162); почте — письмом |

- `NotificationRecipientItem`: `id`, `name`, `channel`, `status`, `telegramKind`, `telegramTitle`, `telegramUsername`,
  `linkedAt`, `confirmedAt`, `codeExpiresAt` (у `pendingLink` — ссылки, у `pendingCode` — кода из письма), `email`
  (адрес виден — администратору он нужен), `codeAttemptsLeft` (только `pendingCode`), `userId`, `userName`, `ruleCount` (в скольких правилах),
  `deliveryCount` (в скольких рассылках отчётов, шаг 166), `createdAt`, `updatedAt`. **Ни кода, ни хэша, ни `chat_id`.**
- `userId` — оператор системы, если получатель — он (для удобства, права это не меняет). `PUT` — полная замена: не
  передан — отметка снимается. Нет такого оператора — 400 `notificationRecipient.userNotFound` (`fieldErrors.userId`).
- Имя занято — 409 `notificationRecipient.nameTaken` (`fieldErrors.name`); нет получателя — 404
  `notificationRecipient.notFound`.
- Маршруты Telegram на получателе другого канала — 400 `notificationRecipient.wrongChannel`. Подтвердить и отклонить можно
  только `pendingConfirm`, иначе 409 `notificationRecipient.wrongState` (условие — в самом `UPDATE`: два оператора
  одновременно не подтвердят дважды).
- После подтверждения и отклонения — сообщение в чат **после коммита**, через очередь доставки (шаг 162) прямо в чат
  (после отклонения чат уже не получатель); ошибка отправки операцию не откатывает — она в журнале отправки.
- Проверка связи: нет получателя — 404; получатель не `active` — 202, а очередь выбросит сообщение с записью
  «получатель не активен». В ограниченном режиме лицензии закрыта, как остальные `POST` раздела.
- Аудит (право `notifications.view`, сущность — `entityType = notificationRecipient`): `created`, `updated`, `deleted`,
  `linkIssued` (новая ссылка без чата), `unlinked` (новая ссылка, прежний чат отвязан), `linked` и `lost` (`actor: null` —
  действие из Telegram; в `linked` — имя и @username из Telegram), `confirmed` (чат или адрес почты), `rejected`,
  `botReplaced`; почта (шаг 170) — `created` + `codeSent` (с адресом), `codeSent`, `emailChanged`, `confirmed`, `lost`
  («почтовый сервер ответил, что такого адреса нет»). Кода в записях нет никогда. SSE —
  `notificationRecipient.*`; ключ клиента — шаг 161.
- Ограниченный режим лицензии: изменения — 403 `license.restricted`; чтение и опрос бота работают.
- Удаление получателя убирает его из правил (`Cascade`); правило без получателей остаётся.

## Правила событий

Шаг 163; ADR-0032, п. 4–5. Правило — «что случилось» (триггеры) + «о ком и где» (область) + «когда активно»
(расписание доступа из справочника; нет — всегда) + «кому» (получатели любого канала и статуса: неактивный просто не
получит). Здесь — справочник; срабатывание — [маршрутизатор](#маршрутизатор-событий) (шаг 164).

### Каталог триггеров

`NOTIFICATION_TRIGGERS` (`shared/src/notifications/triggers.ts`) — **закрытый**: ключи повторены в CHECK
`notification_rule_triggers_trigger`, новый триггер — новая миграция. Названия, описания и группы экрана («Люди»,
«Безопасность», «Система») — `NOTIFICATION_MESSAGES.triggers` и `.triggerGroups`.

| Ключ | Смысл | `scope` | Право | Кадр | Срабатывание |
|---|---|---|---|---|---|
| `arrival` | вошёл на объект снаружи | `person` | `journal.view` | да | 164 |
| `departure` | вышел наружу | `person` | `journal.view` | да | 164 |
| `passage` | любой состоявшийся проход | `person` | `journal.view` | да | 164 |
| `denied` | отказ сотруднику | `person` | `journal.view` | да | 164 |
| `unknownPerson` | отказ без сотрудника: чужая карта, неизвестное лицо | `place` | `journal.view` | да | 164 |
| `doorAlarm` | взлом, дверь долго открыта | `place` | `journal.view` | нет | 164 |
| `deviceTamper` | вскрытие терминала и прочие тревоги, кроме двери | `place` | `journal.view` | нет | 164 |
| `deviceOffline` | не на связи дольше N минут и снова на связи | `place` | `devices.view` | нет | 168 |
| `emergency` | «все двери» — пожар, блокировка, отбой | `none` | `journal.view` | нет | 168 |
| `loginFailures` | вход в систему заблокирован после неудач | `none` | `users.view` | нет | 168 |
| `serverHealth` | проблемы сервера: диск, часы, лицензия, Telegram | `none` | `system.view` | нет | 168 |
| `intercomCall` | вызов с терминала, пока звонит | `place` | `intercom.use` | да | 180 |
| `intercomMissed` | вызов остался без ответа | `place` | `intercom.use` | да | 180 |

`scope`: `person` — фильтры по сотрудникам, подразделениям (всегда с вложенными), дверям, зонам; `place` — только двери
и зоны; `none` — без фильтров. Пустой фильтр — «любые».

### Схема — `saveNotificationRuleSchema`

`name` (1–100), `enabled` (по умолчанию `true`), `triggers` (1+ из каталога), `personaIds`, `departmentIds`, `deviceIds`,
`territoryIds`, `numberIds` (номера домофона, только при триггере вызова — шаг 180; каждый ≤ 100, повторы схлопываются), `activeScheduleId` (`null` — всегда), `attachPhoto` (по умолчанию
`false`), `offlineMinutes` (1–1440, по умолчанию 5), `recipientIds` (1–100). `superRefine`:

- у всех триггеров **один** `scope`, иначе `fieldErrors.triggers` (к чему фильтр сотрудников — непонятно);
- `place` — `personaIds` и `departmentIds` пусты; `none` — пусты все четыре фильтра (ошибка — на своём поле);
- `attachPhoto` — только если у всех триггеров `photo: true` (`fieldErrors.attachPhoto`);
- `offlineMinutes` без `deviceOffline` сбрасывается в 5 без ошибки;
- `emailMode` (`immediate` / `digest`) не передан — по триггерам: сразу, если все — тревоги (`doorAlarm`,
  `deviceTamper`, `unknownPerson`, `emergency`), иначе сводкой (`defaultNotificationEmailMode` — им же форма шага 171);
  `emailDigestMinutes` — 5 / 15 / 60, по умолчанию 5 (шаг 170).

### Подмножество прав

Что получает получатель, решают правила, а не его права (ADR-0032, п. 4) — поэтому у редактора должно быть
`requiredPermission` **каждого** триггера правила: при создании; при изменении — и новых триггеров, и прежних (нельзя
переписать чужое правило с недоступными тебе событиями); при включении и выключении и при удалении — триггеров правила.
Иначе 403 `notificationRule.triggerForbidden`, в `params` — `trigger` (ключ) и `title` (первый по порядку каталога).
Эффективные права — `PermissionsService.getEffectivePermissions` (с `implies`), как при выдаче прав операторам.

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/notification-rules` | `notifications.view` | — | `NotificationRuleItem[]` по имени |
| `GET /api/notification-rules/:id` | `notifications.view` | — | `NotificationRuleItem` |
| `POST /api/notification-rules` | `notifications.manage` | `saveNotificationRuleSchema` | 201 `NotificationRuleItem` |
| `PUT /api/notification-rules/:id` | `notifications.manage` | `saveNotificationRuleSchema` | `NotificationRuleItem` — связи заменяются целиком в транзакции |
| `PUT /api/notification-rules/:id/enabled` | `notifications.manage` | `{ enabled }` | `NotificationRuleItem` |
| `DELETE /api/notification-rules/:id` | `notifications.manage` | — | 204 |
| `POST /api/notification-rules/:id/test` | `notifications.manage` | — | 202 — пример сообщения всем получателям правила (шаг 165) |

- **«Отправить тест»** (шаг 165): пример сообщения **первого** триггера правила — `formatNotificationPreview` (тот же
  текст, что у настоящего события, на данных примера: «Иванов Иван Иванович», первая дверь правила или «Главный
  вход», время — сейчас) с пометкой: заголовок «Тест · …», последняя строка «Пример сообщения правила «…»». Ставится
  в очередь доставки каждому получателю правила (`priority: normal`, источник `test` с id и именем правила);
  неактивного получателя очередь выбросит с записью `recipientInactive`. Права на триггеры не нужны (данные
  вымышленные), правило не меняется, журнал не пишется. Нет правила — 404. У системных триггеров (шаг 168) — их
  настоящий текст на данных примера: пожар «Петров А. А.», 12 из 13 дверей, 124 чел.; «не на связи» с порогом правила;
  блокировка учётки `admin`; «мало места на диске».
- `NotificationRuleItem`: `id`, `name`, `enabled`, `triggers` (по порядку каталога), `personas` (`{ id, name, deleted }`),
  `departments`, `devices` (`{ id, name }`), `territories` (`{ id, name, hidden }`), `activeSchedule` (`{ id, name }` или
  `null`), `attachPhoto`, `offlineMinutes`, `recipients` (`{ id, name, channel, status }`), `createdAt`, `updatedAt`.
  Списки — по имени.
- Имя занято — 409 `notificationRule.nameTaken` (`fieldErrors.name`); нет правила — 404 `notificationRule.notFound`;
  сотрудник, дверь, зона, подразделение, получатель или расписание удалены, пока открыта форма (`P2003`) — 400
  `common.validation`.
- Сохранение без изменений и включение уже включённого — без записи и без строки журнала.
- Аудит (право `notifications.view`, `entityType = notificationRule`): `created`, `updated`, `deleted`, `toggled`
  (`{state}` — «включено»/«выключено»). Расписание в `target` не кладётся: иначе `audit.committed` запустил бы сверку
  терминалов. SSE — ключ клиента `notifications.rules`; `notificationRule.created/updated/deleted` перечитывают и
  получателей (счётчик `ruleCount`).
- Доменное событие не нужно: маршрутизатор перечитывает правила по `audit.committed` с типами `notificationRule.*`.
- Расписание правила удалить нельзя — `schedule.inUseByRules` / `schedule.inUseByGroupsAndRules`
  ([directories](directories.md#schedules--расписания)).
- Ограниченный режим лицензии: изменения — 403 `license.restricted`; чтение открыто.

## Маршрутизатор событий

Шаг 164; ADR-0032, п. 6–7. Записанная строка терминала за ≤ 5 с превращается в сообщения тем получателям, чьи правила
она задевает (сквозной e2e — 0,6 с). Срабатывают триггеры «Люди» и «Безопасность» кроме `emergency`; `deviceOffline`,
`emergency`, `loginFailures`, `serverHealth` — [системные триггеры](#системные-триггеры) (шаг 168).

**Источник — доменные события после коммита**, а не опрос журнала: `journal.committed` (строки, которые записал
`DeviceEvents.commit`) и `passage.decided` (итоги `PassageConfirmations`). Журнал `events` маршрутизатор не читает и
индексов не требует. Событие, пришедшее, пока процесс лежал, не уведомляет (ADR-0032, п. 6). События копятся и
обрабатываются пакетом раз в 500 мс; пакеты и таймер (раз в секунду) идут по одному, по порядку прихода — итог датчика
всегда после своей строки. Нет БД — пакет теряется, в лог одна строка до восстановления.

### Индекс правил

`RuleIndex` — в памяти: включённые правила (по имени) с раскрытыми поддеревьями подразделений
(`findSubtreeIdsMany`), интервалами расписания и **только активными** получателями; устройства — имя и момент
включения фиксации по датчику. Загружается при первом событии, перечитывается по `audit.committed` с типами
`notificationRule.*`, `notificationRecipient.*`, `department.*`, `schedule.*`, `device.*` — не чаще раза в секунду
(событие внутри этой секунды идёт по прежнему снимку). Нет БД при перечитывании — прежний снимок.

### Строка → триггеры

`classifyTerminalEvent` (чистая функция):

| Строка | Кандидаты |
|---|---|
| код из `PASSAGE_CODES`, есть сотрудник | `arrival` (снаружи внутрь) или `departure` (изнутри наружу), затем `passage` |
| категория `denied`, есть сотрудник | `denied` |
| категория `denied` или доступ, **нет** сотрудника | `unknownPerson` |
| `isDoorAlarm` (взлом, не закрыта вовремя) | `doorAlarm` |
| категория `alarm`, не дверь | `deviceTamper` |

Остальное (дверь открыта, кнопка, питание…) — ничего.

### Сопоставление

Для каждого кандидата и каждого правила с этим триггером: сотрудники — `persona_id` в списке; подразделения —
`department_id` **строки** (на момент прохода) в раскрытом наборе; двери — устройство; зоны — `from` **или** `to`;
«когда активно» — `isInsideSchedule(intervals, момент, пояс)` (`shared/src/schedules/inside.ts`: местное время сервера,
начало включительно, конец — нет; интервал всегда внутри суток). Пустой фильтр — без ограничения.

- **Один получатель — одно сообщение о событии.** Совпало несколько правил — сообщение первого по имени, остальные — в
  журнал отправки записью `dropped` / `duplicate` (счётчики канала не растут). Одно правило с приходом и проходом —
  одно сообщение, о приходе.
- **Повтор строки** (страница прочитана дважды) отсекается кэшем последних 10 000 ключей `(устройство, время, номер)`.

### Дверь «по датчику»

Устройство в режиме `doorSensor`, строка доступа не раньше `passage_confirmation_since` — кандидаты **ждут** итога в
памяти (ключ — устройство, время, номер): `confirmed` — сообщение, `abandoned` — тишина, 10 минут без итога — забыть,
в журнал отправки — `dropped` / `noDoorOutcome` на каждого получателя, которому ушло бы. Отказы и тревоги не ждут.
Перезапуск сервера ждущие теряет.

### Свежесть

- Старше 6 ч к моменту обработки — не отдельным сообщением: копится по (правило, устройство, получатель) и через 30 с
  уходит одно «⏱ Получено 140 событий терминала «Склад» за время без связи (08:02–12:31)» (разные сутки — с датами).
- Сводка переживает перезапуск (шаг 190): каждое событие — строка `notification_fold_items` (`kind = 'stale'`,
  устройство, его имя, время события; `due_at` — первое + 30 с). Сводка ушла в очередь — строки удаляются (текст —
  уже в копии сообщения); запуск — строки обратно в сводки с прежним сроком, дочитанное после запуска добавляется к
  ним же.
- Старше 2 мин — `late: true` («⏱ с опозданием» в Telegram).

### Кнопка «Показать пропущенные» (шаг 218)

Под сводкой «за время без связи» **в Telegram** — инлайн-кнопка «📋 Показать пропущенные»; почте кнопки нет.

- **Список.** Строка `stale` в `notification_fold_items` несёт номер события и триггер (`serial_no`, `trigger`) —
  так ключи переживают перезапуск. Сводка уходит → `MissedEventsService.save` пишет её список в
  `notification_missed_events` (`batch_id`, правило, получатель, устройство и его имя, ключ события
  `(occurred_at, serial_no)`, триггер) одним `createMany`; у сообщения — `missedBatchId` (копия в очереди —
  колонка `notification_outbox.missed_batch_id`), транспорт превращает его в кнопку с `callback_data =
  missed:<batch_id>`. Список не записался или у части строк нет ключа (записаны до шага 218) — сводка без кнопки.
  Тексты не хранятся.
- **Нажатие.** Опрос бота принимает `callback_query` (`TELEGRAM_ALLOWED_UPDATES`). `TelegramUpdatesHandler`: чат
  нажатия → получатель; не активный или список не его — «Список уже отправлен или устарел». Иначе `resend`: события
  читаются из `events` по ключу (unique-индекс `(device_id, occurred_at, serial_no)`, пачками по 500), ФИО и зоны —
  одним запросом; **сначала собрать, потом удалить список** `deleteMany` — второе нажатие (другой участник группы)
  получит 0 и отказ. Ответ на нажатие (`answerCallbackQuery`: «Отправляю N событий») и снятие кнопки
  (`editMessageReplyMarkup` с пустой клавиатурой) — сразу клиентом, мимо очереди; снимается при любом исходе.
- **Сообщения** (решение заказчика): до 50 — по одному, тем же `formatNotification`, что живые («с опозданием», кадр —
  если правило его прикладывает и файл ещё есть); больше — сообщения-списки по 30 строк
  «Пропущенные события терминала «Склад» (2/5):» со строками всплеска (`formatBurstLine`). Приоритет всех — `bulk`:
  новые события и тревоги идут впереди, темп чата (1,1 с / 3,1 с) держит очередь — бан Telegram не грозит. Источник
  в журнале отправки — правило.
- **Срок** — 7 дней (решение заказчика): `resend` не видит списки старше, `sweep` удаляет их при запуске и раз в час.
  Удаление правила или получателя уносит списки каскадом.
- Библиотека бота (grammY, «Открытые хвосты» PROGRESS) не нужна: одна кнопка — три вызова Bot API на своём клиенте.

### Сообщение

`formatNotification` — `NotificationContent` без разметки; тексты и значки — `NOTIFICATION_MESSAGES.events`. Сам текст
(значок, заголовок, строки) собирает `terminalNotificationText` из `shared/src/notifications/format.ts` — ею же
предпросмотр редактора правила и «Отправить тест» (шаг 165): сообщение и пример не разойдутся. Время —
в поясе сервера (`NOTIFICATION_TIME_ZONE`). Глагол — по полю сотрудника «Пол» (`personas.gender`): ФИО не склоняется,
а «пришёл/пришла» согласуется.

| Триггер | Значок | Заголовок | Строки |
|---|---|---|---|
| `arrival` | 🟢 | «Иванов Иван Иванович пришёл» / «Петрова Мария пришла» | дверь · направление; время |
| `departure` | ⚪ | «… ушёл» / «… ушла» | то же |
| `passage` | 🔹 | «… прошёл» / «… прошла» | то же |
| `denied` | ⛔ | «Иванов Иван Иванович: отказ в доступе» | дверь; причина из каталога; время |
| `unknownPerson` | ❓ | имя с терминала «Гость — нет в системе», иначе «Неизвестная карта» (код с картой) / «Неизвестное лицо» | дверь; название события; время |
| `doorAlarm` | 🚨 | название события («Взлом двери») | дверь; время |
| `deviceTamper` | 🛠 | название события («Вскрытие: сработал датчик») | дверь; время |

- Дверь и направление: «Главный вход · Снаружи → Офис»; у строки без направления — только дверь. Время события — с секундами,
  «08:57:23, 13 октября» (`notificationTime`): по ним событие находят в журнале. Границы сводок («Проходы 14:02–14:03»,
  «с 08:02 по 12:31») и примерные моменты («не на связи с 14:02») — без секунд. **Номера карты нет никогда** (ADR-0032, п. 4).
- ФИО — одним запросом на пакет (`findNotificationNamesIncludingDeleted`, удалённые тоже), зоны — тоже
  (`findNamesByIdsIncludingDeleted`), устройства — из индекса.
- Приоритет: `doorAlarm`, `deviceTamper`, `unknownPerson` — `alarm`; остальные — `normal`.
- Кадр: правило с `attachPhoto` и триггер с `photo: true` — у сообщения очереди функция `photo()`: файл кадра
  (`PassagePhotoStorage`, ключ строки) ждётся до 5 с с момента отправки (кадр приходит потоком отдельно); нет — текст.
- Источник в журнале отправки — `{ kind: 'rule', id, label: имя правила }`.

### Всплеск

Только для получателей Telegram (у почты — [свои сводки](#сводки-по-почте--maildigest), шаг 170). `BurstFolder` по паре (правило, получатель): больше
5 сообщений за скользящие 60 с — шестое и дальше копятся, раз в 60 с уходят одним сообщением «Проходы 14:02–14:03 (23):»
(или «События …», если в сводке не только проходы) + до 30 строк «• 14:02:15 Иванов И. И. → Офис» (отказ — «• 14:02:40 ⛔
Иванов И. И. · Склад») + «и ещё N». Окно с ≤ 5 строк уходит сводкой, и правило возвращается к отправке по одному;
пустое окно сводки не шлёт. Тревоги (`alarm`) не сворачиваются и не считаются никогда.

Свёрнутое переживает перезапуск (шаг 190): каждая строка — `notification_fold_items` (`kind = 'burst'`, строка
сводки, признак прохода, приоритет; `due_at` — конец окна, `BurstFolder.dueAt(key)`). Сводка ушла в очередь —
`consume(ids)`; запуск — `BurstFolder.restore(key, since, items)`: режим сводки с прежним сроком, счёт «ушедших по
одному» — с нуля, новое до срока — в ту же сводку. Правило выключено — имя из БД.

### Настройки

`NOTIFICATION_ROUTER_SETTINGS` (`router-settings.ts`): пакет 500 мс, индекс — не чаще 1 с, ожидание датчика 10 мин,
старые — 6 ч и сводка через 30 с, «с опозданием» — 2 мин, отсечка повторов — 10 000 ключей, кадр — 5 с (опрос
файла раз в 250 мс), таймер — 1 с, всплеск — 5 за 60 с, 30 строк; с шага 168 — тишина после старта 2 мин, проверка
health раз в 60 с, повтор проблемы без сообщения — 30 мин, эвакуационный список — 10 с. Тест маршрутизатора подменяет очередь сборщиком и
зовёт `flush()` и `tick(now)` с моментом в будущем.

## Системные триггеры

Шаг 168; ADR-0032, п. 5–6. `SystemNotifications` (`router/system-notifications.ts`) — часть маршрутизатора, у которой
источник не строка терминала. Правила — из того же `RuleIndex` (у правила — `offlineMinutes`, у устройства — включено ли,
настроено ли, его зоны). «Когда активно» действует и здесь — на момент события (у «не на связи» — на момент отправки).
**Один получатель — одно сообщение о событии:** совпало несколько правил — сообщение первого по имени (у «не на связи»
второе правило того же получателя — `dropped` / `duplicate`). Сводки всплеска нет. Состояние — только в памяти.

| Триггер | Источник | Сообщение | Приоритет |
|---|---|---|---|
| `emergency` | `doors.allCommanded` | «🔥 Все двери открыты — Петров А. А., 14:05» / «🔒 Все двери заблокированы — …» / «✅ Двери в обычном режиме — …»; строка «Выполнено на 12 из 13 дверей» | `alarm` |
| `deviceOffline` | `device.connectionChanged` | «🔌 Терминал «Склад» не на связи 5 мин (с 14:02)»; вернулся — «✅ Терминал «Склад» снова на связи (без связи 12 мин)» | `alarm` / `normal` |
| `loginFailures` | `audit.committed`: `auth.tooManyAttempts`, `auth.accountLocked` | «🔐 » + готовый `summary` строки журнала; время | `alarm` |
| `serverHealth` | `HealthService` раз в 60 с | «⚠️ Сервер: мало места на диске» / «✅ Устранено: мало места на диске» | `normal` |

Тексты — `NOTIFICATION_MESSAGES.system` и функции `doorsNotificationText`, `deviceOfflineText`, `deviceOnlineText`,
`loginNotificationText`, `healthNotificationText` (`shared/src/notifications/format.ts`) — ими же предпросмотр редактора.

### «Все двери» (`emergency`)

- `DeviceControlService.doorAll` эмитит `doors.allCommanded` после того, как ответили все двери (каждая принятая — своя
  запись `device.doorControlled`, как раньше). «Открыть на миг» все двери — не авария: события нет.
- **Пожар (`holdOpen`)** — эвакуационный список: **один** документ на все правила (`ReportDocumentsService.export`,
  отчёт `evacuation`, автор — оператор команды, `source: 'manual'`, `bypassLimiter` — мимо лимитера отчётов: запрос
  лёгкий, табеля в очереди не ждёт). Сообщение уходит **с документом** (подпись — текст сообщения и «На объекте: N чел.»).
- Список не построился за `evacuationTimeoutMs` (10 с) или отказал — сообщение без документа со строкой «На объекте:
  124 чел. Список не сформирован: не успел за 10 с» (или текст ошибки из каталога); число — `PresenceService.summary()`
  (`presenceSql`), не узнать и его — «нет данных». Опоздавшая сборка документа доделывается: он есть в
  `report_documents`, но никуда не отправлен.
- Работа идёт мимо общей цепочки системных триггеров: сообщения о связи не ждут сборки PDF.

### Связь терминалов (`deviceOffline`)

- `DeviceConnections.setState` эмитит `device.connectionChanged { deviceId, online, at }` только при смене «на связи ↔
  не на связи»; попытка подключения (`connecting`) — не вердикт. Первый вердикт после старта тоже сообщается: терминал,
  мёртвый с запуска, — `online: false`. `at` — начало простоя (первая неудачная проверка).
- На устройство — запись в памяти «с какого момента не на связи»; таймер (`tickMs`) сверяет её с правилами: у каждого
  правила свой порог `offlineMinutes`, срок — не раньше `startupQuietMs` (2 мин) после старта сервера (все подключаются
  заново). Вернулось после сообщения — «снова на связи» тем же получателям; раньше порога — тишина.
- Выключенное оператором (`enabled = false`) и не настроенное (`connectionGap`) — тишина; отсчёт идёт заново с момента,
  когда его включили или настроили. Удалённое — забывается.
- Фильтры правила: двери — устройство; зоны — внутренняя **или** внешняя зона двери.

### Входы в систему (`loginFailures`)

`AuditCommittedEntry.eventKey` (`{ occurredAt, id }` строки `events`) — по ключам пакета одним запросом
(`AuditSummariesRepository`, `occurred_at` в условии отсекает партиции) читается готовый `summary`: текст сообщения и
журнала совпадают. Правил с `loginFailures` нет — запроса нет.

### Состояние сервера (`serverHealth`)

- `ServerHealthFeed` — источник проблем: `HealthService` регистрирует в нём свой `check()` при старте (health сам зависит
  от рассылок, поэтому не наоборот). Тот же расчёт, что `GET /api/health`, без HTTP.
- Раз в `healthIntervalMs` (60 с): новая проблема — сообщение, ушедшая — «Устранено» (только если о её появлении
  сообщали). Вернулась раньше `healthRepeatQuietMs` (30 мин) после устранения — без сообщения (и без «устранено»
  потом). **Первая проверка после старта только запоминает набор.**
- Проблема канала не уходит в этот же канал: `telegram.unreachable`, `telegram.keyMismatch` — только получателям других
  каналов (с шага 170 — почта); проблемы почты `mail.unreachable`, `mail.authFailed`, `mail.keyMismatch` (шаг 169) — только в Telegram.
- Тексты — `NOTIFICATION_MESSAGES.system.healthProblems` по кодам `HEALTH_PROBLEMS`.

### Шаблоны правил

На вкладке «Правила» — меню «Из шаблона» рядом с «Новое правило» (и в пустом состоянии): «Пожарная тревога —
эвакуационный список» (`emergency`), «Терминалы не на связи» (`deviceOffline`), «Безопасность входа» (`loginFailures`),
«Проблемы сервера» (`serverHealth`), «Приход и уход сотрудника» (`arrival`, `departure`), «Вызовы домофона — охране»
(`intercomCall`, `intercomMissed`; кадр выключен — оператор решает сам, см. предупреждение о Telegram). Шаблон открывает шторку с
названием и событиями, получателей оператор выбирает сам. Шаблон с событием, на которое у оператора нет права, —
неактивен (`client/src/components/notifications/rule-templates.ts`).

## Вызовы домофона (шаг 180)

`router/intercom-notifications.ts`, подписчик `intercom.callStateChanged` ([intercom](intercom.md#вызов-по-номеру-шаг-215)).
Всё — в памяти; одна цепочка держит порядок состояний вызова.

| Состояние | Триггер | Сообщение | Приоритет | Почта |
|---|---|---|---|---|
| `ringing` | `intercomCall` | «🔔 Вызов на 5 «Начальник производства» с «Вход в цех»» + время | `alarm` | всегда сразу |
| `missed` | `intercomMissed` | «📵 Пропущенный вызов на 5 …» + «Звонил N с» (меньше секунды — без строки) + время | `normal` | по режиму правила |
| `answered` | — | «✅ Ответил(а) Петров А. А.» + тот же вызов, только тем, кому ушёл `intercomCall` этого вызова | `normal` | сразу (`trigger: intercomCall`) |
| `ended` | — | не сообщается | | |

- Адресатов нет в браузере — только пропущенный `unavailable`, без «Вызова» перед ним (решение заказчика, 2026-11-08).
- Любая причина пропуска (`noAnswer`, `unavailable`, `allDeclined`, `cancelled`) — `intercomMissed`.
- Фильтры: двери и зоны — по размещению терминала, расписание, номера (`notification_rule_intercom_numbers`, только эти
  два триггера; другие триггеры того же правила не затрагиваются). У «Центра» без номера правило с фильтром номеров не срабатывает.
  Удаление последнего номера фильтра делает правило «любые номера» — как у дверей и зон.
- Один получатель — одно сообщение (первое правило по имени), остальным правилам — `duplicate`.
- Кадр при `attachPhoto`: у вызова — снимок движка (шаг 217, второй раз терминал не снимается), у пропущенного — файл снимка
  (`IntercomSnapshotStore`). Нет снимка — без кадра. Запись о вызове с кадром — 5 минут от `ringing`
  (`INTERCOM_CALL_MEMORY_MS`), чтобы очередь при упавшем канале не копила кадры в памяти; позже уходит текст.
- `photoKey` очереди — только для кадров проходов: сообщение о вызове, сохранённое на диск, после перезапуска уходит без кадра.

Редактор: группа «Домофон», поле номеров из `GET /intercom/numbers/options` (право `intercom.use`).

## Отчёты по расписанию

Шаг 166; ADR-0032, п. 5. «Каждый будний день в 9:30 — «Не пришли сегодня» директору», «1-го числа — табель за
прошлый месяц бухгалтерии»: сохранённый отчёт (шаг 147) + частота и время → PDF-документ (ADR-0030) и сводка —
получателям любого канала через общую очередь доставки. Экран — шаг 167 ([client.md](client.md#отчёты-по-расписанию-и-журнал-отправки-шаг-167)).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/report-deliveries` | `notifications.view` | — | `ReportDeliveryItem[]` по имени |
| `POST /api/report-deliveries` | `notifications.manage` | `saveReportDeliverySchema` | 201 `ReportDeliveryItem` |
| `PUT /api/report-deliveries/:id` | `notifications.manage` | то же | `ReportDeliveryItem` — дни и получатели заменяются целиком |
| `PUT /api/report-deliveries/:id/enabled` | `notifications.manage` | `{ enabled }` | `ReportDeliveryItem` |
| `POST /api/report-deliveries/:id/run` | `notifications.manage` | — | 202 — «Отправить сейчас» |
| `DELETE /api/report-deliveries/:id` | `notifications.manage` | — | 204 |

- `saveReportDeliverySchema` (`shared/src/schemas/report-delivery.ts`): `name` (1–100), `enabled` (по умолчанию `true`),
  `presetId`, `frequency` (`daily`/`monthly`), `weekdays` (1 — понедельник … 7 — воскресенье, ≥ 1 у `daily`; у `monthly`
  отбрасываются), `dayOfMonth` (1..28, обязателен у `monthly`; у `daily` — `null`), `time` (`ЧЧ:ММ`, 00:00–23:59 →
  `timeMinute`), `format` (`pdf`/`summary`/`both`, по умолчанию `both`), `recipientIds` (1–100).
- **Набор — только свой:** `presetId` чужого оператора (или удалённый) — 404 `common.notFound`, как в шаге 147. Владелец
  рассылки — владелец набора; при изменении чужой рассылки набор снова выбирается из своих — владелец меняется.
- `ReportDeliveryItem`: `id`, `name`, `enabled`, `preset` (`{ id, name, reportType }`), `owner` (`{ id, name }`),
  `frequency`, `weekdays`, `dayOfMonth`, `time` (`ЧЧ:ММ`), `format`, `recipients` (`{ id, name, channel, status }` по
  имени), `nextRunAt` (`nextRun` от «сейчас»; у выключенной — `null`), `lastRun` (`{ at, status, errorCode,
  errorMessage }` или `null`), `createdAt`, `updatedAt`.
- Имя занято — 409 `reportDelivery.nameTaken` (`fieldErrors.name`); нет рассылки — 404 `reportDelivery.notFound`; набор
  или получатель удалены, пока открыта форма (`P2003`), — 400 `common.validation`. Сохранение без изменений и
  включение уже включённой — без записи и без строки журнала.
- Аудит (право `notifications.view`, `entityType = reportDelivery`): `created`, `updated`, `deleted`, `toggled`
  (`{state}`), `runRequested`. Транзитный `reportDelivery.ran` — плановый запуск записал итог (одним ключом на все
  рассылки). SSE-ключ клиента — `notifications.deliveries` (шаг 167). У получателя `deliveryCount` — в скольких рассылках он есть.
- Удаление сохранённого отчёта удаляет его рассылки (`Cascade`, без своей строки журнала — есть `reportPreset.deleted`).
- Ограниченный режим лицензии: изменения и «Отправить сейчас» — 403 `license.restricted`; чтение открыто, плановые
  запуски идут (ADR-0032, п. 9).

### Когда запускать

`shared/src/notifications/delivery-schedule.ts` — чистые функции, местное время в поясе отчётов (`REPORT_TIME_ZONE`,
пояс сервера) через `zoned.ts`:

- `nextRun(schedule, after, tz)` — первый плановый момент строго после `after`;
- `dueRun(schedule, lastRunAt, now, tz)` — последний наступивший (≤ `now`) момент, если он позже `lastRunAt` **и позже
  `since`**, иначе `null`. `since` — `updated_at` рассылки: момент, наступивший до создания, изменения или включения,
  не выполняется («вчерашняя» отправка не уходит сразу после создания). Отметка о запуске `updated_at` не трогает.

### Планировщик — `ReportDeliveryScheduler`

Тик раз в 30 с (в тестах выключен — `REPORT_DELIVERY_SCHEDULER_ENABLED`; тест зовёт `tick(now)` и `whenIdle()`).
Включённые рассылки — в памяти (только поля расписания), перечитываются по `audit.committed` с типами
`reportDelivery.*` и `reportPreset.*`; нет БД — прежний снимок.

Для каждой рассылки с `dueRun ≠ null`, по порядку:

1. **Часам сервера нет доверия** (`ClockTrust.state().trusted === false`, ADR-0014) — ничего не запускается и не
   пишется; в журнал отправки — одна запись на плановый момент каждому получателю: `dropped` / `clockUntrusted`
   («отложено: часы сервера не подтверждены»). Часам поверили — тот же момент уходит (если не старше 3 ч). Проверка
   доверия — **раньше** проверки 3 ч: пропуск по неверным часам записал бы в `last_run_at` момент из будущего, и
   настоящие запуски не выполнялись бы, пока часы его не догонят.
2. **Плановый момент старше 3 ч** — пропуск: `last_run_status = skipped`, `last_error_code = reportDelivery.missed`,
   `last_run_at = плановый`; ничего не шлётся.
3. Иначе — в очередь в памяти. Очередь выполняется **по одной** рассылке, под общим лимитером отчётов (ADR-0029,
   п. 5): `reports.busy` — повтор не раньше чем через 60 с. Нет БД — тоже повтор, запуск не теряется.

**Выполнение:**

1. Владелец активен (`users.is_active`) и у него **сейчас** есть право на тип отчёта (`PermissionsService` — права из
   БД, кэш сбрасывается при их изменении) — иначе `failed`, `reportDelivery.ownerNoAccess`.
2. Параметры — `presetToReportQuery(preset)`. Период — относительно **планового** момента: опоздавший в 10:15 запуск
   строит отчёт «на 9:30» (вчера, прошлый месяц — как в 9:30). Отчёт «на сейчас» — за **сегодня** или без периода
   («Не пришли», присутствие, эвакуация) — на момент фактического запуска; если запуск позже планового больше чем на
   5 мин, в подзаголовок (и в PDF, и в сводку) добавляется «Сформирован с опозданием в 10:15». `generatedAt` документа —
   настоящее время сборки.
3. Формат с PDF — `ReportDocumentsService.export(…, 'schedule', { now, generatedAt, extraSubtitle })`: документ в
   `report_documents` с `source = schedule`, автор — владелец (снимок имени), запись журнала `report.exported` от его
   имени; QR — `PUBLIC_BASE_URL/verify/<номер>#<ключ>` или `reflex:doc:<номер>#<ключ>` (ADR-0030, п. 6; ADR-0041);
   «Адрес проверки» в письме — тот же, с ключом оригинала. Повтор — новый документ. Формат `summary` — `ReportsService.run` без документа.
4. Сводка — `summarizeReport(result)` (`shared/src/notifications/report-summary.ts`): значок 📊, заголовок отчёта,
   подзаголовок (период, область, пометка об опоздании), показатели «Метка: значение», до 10 первых строк первого
   табличного раздела («• ячейки через « · »», группа — её заголовок) и «и ещё N» или «Нет данных»; не длиннее 1000
   знаков. `format = pdf` — подпись из одного заголовка.
5. Каждому **активному** получателю (любого канала) — сообщение очереди с `priority: bulk`, `document` (если есть) и
   источником `{ kind: 'delivery', id, label: 'Рассылка «…»' }`. Telegram — документ с подписью (или текст), почта
   (шаг 170) — письмо с вложением.
6. `last_run_at = плановый`, `last_run_status = ok` — одним `UPDATE` (не журнал: одна запись на запуск); в снимке
   памяти — сразу, чтобы следующий тик не поставил тот же момент.

- **Ошибка формирования** (`reports.timeout`, `reports.tooLarge`, `reportDelivery.ownerNoAccess`, …) — `failed` с
  кодом; получателям ничего не уходит, в журнал отправки — запись `failed` с кодом каждому получателю.
- **«Отправить сейчас»** — то же выполнение вне расписания на момент запроса, в той же очереди; `last_run_*` **не**
  меняет; можно и у выключенной рассылки. Плановый запуск выключенной или удалённой, пока ждала очереди, —
  отменяется.
- Константы — `report-delivery-scheduler.ts`: тик 30 с, догон 3 ч, повтор при занятом лимитере 60 с, «с опозданием» —
  5 мин.

## Опрос бота

`TelegramPoller` — long polling (ADR-0032, п. 1), пока бот включён, настроен и токен читается текущим ключом.

- Запускается при старте и **перезапускается при сохранении настроек бота**; останавливается в `onModuleDestroy`
  (`AbortController` обрывает ждущий `getUpdates`). Перезапуски идут цепочкой — двух циклов не бывает.
- В тестах выключен (`TELEGRAM_POLLING_ENABLED` = `!config.isTest`), как фоновая работа с устройствами; тест включает
  его явно: `overrideProvider(TELEGRAM_POLLING_ENABLED).useValue(true)`, паузы укорачивает `TELEGRAM_POLL_DELAYS`.
- Цикл: `getUpdates(offset, 30, signal, ['message', 'my_chat_member', 'callback_query'])`. `offset` — в памяти (после перезапуска процесса
  Telegram отдаст необработанное за 24 ч повторно — обработка идемпотентна: код одноразовый, переходы статусов —
  условием в `UPDATE`). У другого бота `offset` начинается с нуля.
- Ошибки: пауза 1 → 2 → 4 … → 60 с с разбросом ±20 %; удачный запрос сбрасывает счётчик. 409 «другой процесс опрашивает
  этого бота» — пауза 60 с и одна строка в логе до следующего удачного запроса. Сбой обработки одного обновления
  пишется в лог (номер обновления и имя ошибки, без текста) и не останавливает опрос.
- **Признак связи** (шаг 187): удачный `getUpdates` при канале Telegram на паузе в очереди доставки
  (`outbox.isPaused('telegram')`) — `outbox.markChannelUp('telegram')`: интернет вернулся — накопленное уходит в
  пределах минуты (пауза опроса — до 60 с), не дожидаясь паузы канала.

`TelegramUpdatesHandler` обрабатывает обновления по одному, по порядку:

| Обновление | Что происходит | Ответ в чат |
|---|---|---|
| `/start <код>` (в группе — `/start@<бот> <код>`) | по `sha256(код)` — получатель в `pendingLink` с неистёкшим сроком → `chat_id`, вид, имя, @username, `linked_at`, код стирается, `pendingConfirm`, аудит `linked` | «Запрос отправлен, дождитесь подтверждения…» |
| тот же, но чат уже у другого получателя | ничего не меняется | «Чат уже подключён…» |
| неверный или истёкший код | ничего | «Ссылка устарела или неверна…» |
| `/help`, `/start` без кода | ничего | справка |
| `/stop` от активного получателя | `left`, аудит `lost` | «Рассылка остановлена…» |
| `my_chat_member`: пользователь заблокировал бота (`kicked` в личке) | `blocked`, аудит `lost` (из `pendingConfirm` и `active`) | — |
| `my_chat_member`: бота исключили из группы (`left`/`kicked`) | `left`, аудит `lost` | — |
| `message.migrate_to_chat_id` | `chat_id` заменяется новым (без аудита: чат тот же) | — |
| всё остальное, команды другому боту | молча игнорируется | — |

- Ответы на неверный код и справку — не больше 5 на чат в час (счётчик в памяти, общий для обоих), дальше бот молчит.
- Тексты бота — `NOTIFICATION_MESSAGES.bot` (`shared/src/messages/notifications.ts`): заголовок и строки ниже, в
  чате заголовок — жирный. Ответы уходят **через очередь доставки** (шаг 162, `priority: normal`, источник `system`),
  прямо в чат: у неверного кода и справки получателя нет. Тексты входящих сообщений не логируются.

## Очередь доставки

Шаг 162; ADR-0032, п. 7; ADR-0034, п. 2–3. Все сообщения — Telegram и (с шага 170) письма — идут через **одну**
очередь в памяти `NotificationOutbox`. Сообщение собирается один раз без разметки канала (`NotificationContent`:
значок, заголовок, строки, момент, «с опозданием», приоритет, ключ триггера — только простой текст); канал сам
превращает его в свой вид. Вложения — не в `content`, а в сообщении очереди: кадр — ленивой функцией
`photo()`, документ — байтами.

```ts
outbox.enqueue({ recipientId, content, photo?, photoKey?, document?, source: { kind, id?, label }, createdAt });
// ответ бота — прямо в чат, без получателя:
outbox.enqueue({ telegramChat: { chatId, name, recipientId }, content, source, createdAt });
// письмо с кодом — прямо на адрес, получатель ещё pendingCode (шаг 170):
outbox.enqueue({ directEmail: { address, name, recipientId }, content, mail: { kind: 'code', code }, source, createdAt });
```

`mail` — вид письма, которого нет в `content` (код, сводка); у документа отчёта — `verification` (номер и адрес проверки).

- **Очередь на получателя** (ответы бота — на чат), внутри — `alarm` → `normal` → `bulk`, затем по порядку
  постановки. Голова выбирается заново перед каждой отправкой: тревога, пришедшая во время паузы, уходит первой. В
  полёте — не больше одного сообщения на получателя и `maxInFlight` транспорта всего.
- **Получатель читается в момент отправки**: `NotificationRecipientDirectory` держит в памяти всю таблицу (одним
  запросом) и сбрасывает кэш по `audit.committed` с типами `notificationRecipient.*`. Не `active` (или удалён) —
  сообщение выбрасывается с записью `recipientInactive`; канал без транспорта — `channelNotConfigured`. Справочник не ответил (нет БД) — сообщение ждёт с отсрочкой, как при `temporary`.
- **Темп**: интервал `pacing(recipient).spacingMs` от начала прошлой отправки получателю; пустая очередь хранит его
  (и паузу) ещё минуту, поэтому темп держится и между «пачками».

| Класс `DeliveryError.kind` | Действие очереди | Запись |
|---|---|---|
| `rateLimited(retryAfterMs)` | пауза этого получателя, потом то же сообщение | `retrying` |
| `temporary` | беда одного получателя: его отсрочка 2, 4, 8 … 30 мин, **без предела срока** — сообщение ждёт, пока не уйдёт (шаг 186) | `retrying` на каждую попытку |
| `recipientGone(status)` | получатель → `blocked`/`left` (из `active`), транзакция + аудит `notificationRecipient.lost` (`actor: null`); очередь получателя очищается | `failed` с кодом канала, остальные — `dropped` `recipientGone` |
| `recipientMoved(chatId)` | адрес уже обновлён транспортом: кэш сбрасывается (у ответа бота — новый чат в сообщении), повтор сразу | `retrying` |
| `channelUnavailable` | нет связи с сервером канала: пауза **всего канала** `channelPauseMs(failures)` — 1, 2, 4 … 30 мин с разбросом ±20 %; по её истечении — **проверка связи**, а не сообщение (ниже). Остальные каналы работают; на паузе сообщения канала не пробуются | `retrying` — **одна на переход канала в паузу**; отказы других сообщений, бывших в полёте, и неудачные проверки — без записи |
| `rejected` | выбросить | `failed` с кодом |

Предела по возрасту нет (ADR-0035, п. 5): сообщение уходит из очереди, только когда доставлено, отклонено
(`rejected`), получатель не активен или потерян, или вытеснено переполнением. Ушедшее позже 5 мин после постановки
(`DELAYED_AFTER_MS`, от `createdAt`) транспорт помечает строкой «⏱ доставлено с задержкой» — в Telegram последней
(после «с опозданием»), в письме — над подвалом. Константы — `TEMPORARY_RETRY_*`, `CHANNEL_PAUSE_FIRST_MS`,
`CHANNEL_PAUSE_MAX_MS`, `CHANNEL_PAUSE_JITTER` в `notification-outbox.ts`; разброс — `outbox.random` (тесты
подставляют постоянное).

**Состояние канала и проверка связи** (шаг 187; ADR-0035, п. 7). У канала в очереди: `pausedUntil` (`0` — на связи;
иначе момент следующей проверки — истёкшая пауза ещё не «на связи»), `failures` (канальных ошибок и неудачных проверок
подряд), `since` (начало паузы), `lastErrorCode` (код последней канальной ошибки или проверки; не сбрасывается),
`probing` (идущая проверка).

- Цикл получателя, упёршийся в паузу канала, зовёт `ensureProbe(channel)` и ждёт её. Проверка **одна на канал**,
  сколько бы получателей ни ждало: дождаться `pausedUntil`, затем `transport.probe()` — Telegram `getMe`, почта — вход
  на SMTP без письма (`MailSender.verify`). Удалась — `markChannelUp`; не удалась (любой класс, в т. ч. `rejected`
  `channelOff`/`mailOff`) — пауза следующей длины, сообщения не пробуются.
- **`markChannelUp(channel)`** (публичный): пауза снята, `failures = 0`, `since = null`; у сообщений канала сброшены
  адресные отсрочки (`temporary`) — повтор сразу; пауза получателя по `retry_after` (`rateLimited`) **не**
  сбрасывается — её требует Telegram. Ждущие циклы канала будятся (`interrupt`) и уходят в обычном темпе. Вызывают:
  удачная проверка, удачная отправка, пока канал на паузе (сообщение было в полёте), удачный `getUpdates` опроса бота.
- `isPaused(channel)` — канал на паузе; опрос бота зовёт `markChannelUp` только тогда.
- Пришедшее во время проверки просто ждёт в очереди и уходит вместе с остальными.
- **Состояние для экрана** (шаг 188; ADR-0035, п. 8): `channelStates()` — `DeliveryChannelState` по каждому из
  `DELIVERY_CHANNELS`: `state` (`ok` — на связи; `paused` — нет связи, ждёт проверки; `off` — нет транспорта
  или `transport.isEnabled()` ложно: Telegram — бот включён, токен есть и под текущим ключом, по `TelegramBotState`
  без БД; почта — `activeSender() !== null`), `since` и `nextAttemptAt` (начало паузы и следующая проверка, ISO),
  `lastErrorCode` (только у `paused`), `queued` и `oldestQueuedAt` (`createdAt` самого старого ждущего).
  Сообщение в полёте и получатель, чей канал ещё не прочитан, в `queued` канала не входят.
- **«Отправить сейчас»** `retryNow(channel)`: проверка связи сразу — у канала на паузе пауза кончается сейчас
  (ждущая проверка просыпается; идущая не повторяется — ждём её итог), у канала на связи — та же проверка.
  Удалась — `markChannelUp` (и на связи: адресные отсрочки сброшены, ждущее уходит сразу; пауза `retry_after`
  остаётся); нет — пауза следующей длины. Чаще раза в 5 с на канал (`RETRY_NOW_MIN_INTERVAL_MS`) — без проверки,
  текущее состояние. Выключенный канал не проверяется. Неудачная проверка не ставит паузу, если связь вернулась
  другим путём, пока она шла (счётчик `ups` в `markChannelUp`).

- **Переполнение**: у получателя больше 200 ждущих — выбрасываются самые старые `normal`/`bulk` (запись `overflow`),
  в конец — одно «Пропущено N сообщений из-за перегрузки» (N растёт, сообщение у получателя одно). Тревоги не
  выбрасываются. Всего больше 5000 ждущих — новые `bulk` не принимаются (`overloaded`).
- **Журнал отправки** — кольцо из 500 записей в памяти: время, получатель (id, имя, канал), источник, итог
  (`sent` / `retrying` / `dropped` / `failed`), код ошибки, `content.title` (80 символов). Ни текста сообщения
  целиком, ни id чата. Счётчики по каналам (`sent`, `failed`, `dropped`, `queued`) — с запуска сервера.
- **Остановка** (`onModuleDestroy`, шаги 185, 190): несохраняемые (ответы бота, письма с кодом), кроме
  тревог, выбрасываются (`shutdown`); ждущие сводки в очередь не ставятся — они в `notification_fold_items`; **сохраняемые не выбрасываются**. Досылаются только тревоги, не дольше 5 с;
  очередь без тревог паузу не ждёт (`interrupt`), поэтому остановка без тревог — сразу. Затем `store.flushAll()`
  дописывает в БД всё неотправленное (и то, что было в полёте). В лог — только числа («N saved for restart,
  M dropped, K alarms undelivered»). Новое после начала остановки: несохраняемое — `shutdown`, сохраняемое
  принимается (уйдёт в БД с остальным), после записи хранилища — `shutdown`.
- **Запуск** (`onApplicationBootstrap`, после регистрации транспортов в `onModuleInit`): `store.loadPending()` —
  прочитанное встаёт в очереди с отрицательными `seq`: раньше всего, что пришло после запуска, в прежнем порядке
  (приоритет по-прежнему первым); затем переполнение и отправка. Пока идёт первое чтение, циклы отправки ждут его
  перед отправкой. БД не ответила — `warn` (не чаще раза в 10 мин) и повтор через 10 с до остановки; новое в это время
  уходит, сохранённое встанет перед ещё не отправленным, когда прочитается. В лог — «restored N unsent messages».
  `whenRestored()` — для тестов.
- **Что теряется при перезапуске**: только сообщения последних ~3 с перед **внезапным** отключением питания (они
  ещё не записаны — ADR-0035, п. 2–3), ответы бота и письма с кодом, журнал отправки (кольцо в памяти). Сообщение,
  доставленное за ≤ 1 с до отключения питания, может прийти повторно («хотя бы один раз»).
- **Хранилище неотправленного** (шаг 184, ADR-0035, п. 2–4) — `OutboxStore` (токен `OUTBOX_STORE`, интерфейс
  `OutboxPersistence`: `track`, `settle`, `flushAll`, `loadPending`). Очередь вызывает его с шага 185: `track` — при
  постановке (и для «Пропущено N»), `settle` — при любом итоге (отправлено, выброшено, отклонено, получатель потерян —
  все его сообщения, вытеснено переполнением); `retrying` — не итог. Без провайдера (тесты очереди) —
  `nullOutboxStore`.
  **Пишется** сообщение получателю из таблицы (`recipientId`), ждущее дольше `persistAfterMs` (3 с) с постановки:
  содержимое колонками, строки текста — `notification_outbox_lines`, документ — одна строка на всех получателей
  (один объект `OutgoingDocument` — одна строка), кадр — ключом `photoKey` (байты кадра не пишутся). Итог
  записанного — строка удаляется; документ — с последним сообщением. Запись и удаление — **пачкой раз в секунду**
  (`flushMs`), одной транзакцией; таймер идёт, только пока есть работа. Ушло быстрее 3 с — в БД не пишется ничего.
  **Не пишутся**: письмо с кодом (`mail`; письмо-сводка с `digestItemIds` пишется — шаг 190), ответы бота в чат (`telegramChat`), сообщение
  получателю, удалённому, пока оно ждало. Нет БД — пачка повторяется на следующем тике (в лог — имя ошибки, не
  чаще раза в 10 мин). `flushAll` (остановка) пишет всё ждущее сразу, без отсрочки; после него `track` не пишет.
  `loadPending` (запуск) читает таблицу целиком; кадр сохранённого сообщения берётся с диска по ключу без ожидания.
  Тексты, адреса и id чатов не логируются. Настройки — `OUTBOX_STORE_SETTINGS` (`persistAfterMs = 0` — писать
  каждое сразу).
- **Время** — `OutboxClock { now(); sleep(ms, signal) }` (DI-токен `OUTBOX_CLOCK`); тесты — `VirtualClock`.
- В тестах очередь работает (без сообщений она ничего не делает): ответы бота в e2e идут через неё, с настоящим темпом.

### Транспорт Telegram

`TelegramTransport` регистрируется в очереди сам (`onModuleInit`). Клиент — сохранённого и **включённого** бота
(`activeClient`), кэшируется до сохранения настроек; бот выключен, не настроен или под чужим ключом — `rejected`
`channelOff`.

- **HTML**: `tgHtml` — шаблонная функция, экранирует каждую подстановку (`&`, `<`, `>`, `"`), вложенный `TelegramHtml`
  вставляется как есть. `TelegramHtml` — класс с `#private`-полем: TypeScript сравнивает такие типы по имени, и
  строка вместо него — ошибка компиляции. `renderTelegram(content)` — значок и **жирный** заголовок первой строкой,
  строки ниже, «⏱ с опозданием» при `late`, «⏱ доставлено с задержкой» при `delayed` (шаг 186).
- **Что отправляется**: `photo()` вернул байты — `sendPhoto` с подписью; `document` — `sendDocument`; иначе
  `sendMessage` (без превью ссылок). Кадр не загрузился (ошибка или `null`) — текст. Подпись длиннее 1024 — с
  вложением только первая строка, остальное следом текстом. Текст длиннее 4096 — несколько сообщений по границам
  строк (строка длиннее предела режется, но не внутри тега и не внутри `&…;`), между частями — темп чата. Часть
  уже ушла, а следующая не удалась — повтор отправит сообщение целиком заново.
- **Темп**: личный чат — 1,1 с, группа — 3,1 с; `maxInFlight` 4; не больше 25 вызовов в любую секунду (общий
  счётчик транспорта, у Telegram — 30).

| Ответ Telegram | Класс |
|---|---|
| 429 | `rateLimited(retry_after)` |
| сеть, таймаут, 5xx | `channelUnavailable` |
| 403; 400 `chat not found` | `recipientGone`: личный чат — `blocked`, группа — `left` |
| 400 с `migrate_to_chat_id` | новый `chat_id` в БД (без аудита: чат тот же) + `recipientMoved`; новый id уже занят — `rejected` |
| 400 «can't parse entities» | один повтор без разметки (теги вырезаны) и предупреждение в лог без текста — это ошибка кода |
| 401 | `channelUnavailable` (клиент пересоздаётся) |
| прочие | `rejected` с кодом |

Проверка связи `probe()` (шаг 187) — `getMe` тем же клиентом (итог обновляет статус бота), ошибка — тем же `classify`
(отказы «по чату» без чата — `rejected`); бот выключен — `rejected` `channelOff`.

### Транспорт почты

`MailTransport` (шаг 170; ADR-0034, п. 3, 6, 8) регистрируется в очереди сам. Каждому получателю — своё письмо: один
адрес в `To` и в конверте, без копий и `BCC`. Отправитель — `MailSettingsService.activeSender()`; почта выключена, не
настроена или пароль под чужим ключом — `rejected` `mailOff`; нет адреса — `rejected` `noAddress`.

- **Темп**: адрес — не чаще раза в 2 с; `maxInFlight` 2 (пул SMTP); всего — не больше `max_per_hour` настроек за любой
  час (скользящее окно в памяти): лишнее ждёт свободного места в окне (сообщение держит слот отправки).
- **Ошибки** — `classifySmtpError` ([таблица](#классы-ошибок--classifysmtperror)): 450–452 и прочие 4xx — отсрочка адреса; сеть,
  таймаут, 421, 535/534/530, сертификат — пауза канала (Telegram работает), у входа — health `mail.authFailed`; 550/551/553 на `RCPT TO` — получатель `blocked` и
  `notificationRecipient.lost`; прочие 5xx — `failed`.
- **Проверка связи** `probe()` (шаг 187): `activeSender().verify()` — вход на SMTP без письма, ошибка —
  `classifySmtpError`; почта выключена — `rejected` `mailOff`.

### API

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /api/notifications/log` | `notifications.view` | `DeliveryLogResponse`: `{ records: DeliveryRecord[]; stats: DeliveryStats }` — последние 500, новые сверху; статистика по каналам `telegram`, `email` |
| `GET /api/notifications/channels` | `notifications.view` | `DeliveryChannelState[]` — по `telegram`, `email` (шаг 188) |
| `POST /api/notifications/channels/:channel/retry` | `notifications.manage`, открыт в ограниченном режиме | 200 `DeliveryChannelState` — проверка связи сейчас; не удалась — 200 с `state: 'paused'`, не ошибка. Канал `off` — 409 `notifications.channelOff` (`params.channel`). Аудита нет |

Чтение открыто и в ограниченном режиме лицензии; рассылка в нём работает (ADR-0032, п. 9).
