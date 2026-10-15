# Рассылки: notifications

`packages/server/src/modules/notifications/` · Решения — [ADR-0032](../adr/0032-telegram-notifications.md) (Telegram)
и [ADR-0034](../adr/0034-email-notifications.md) (почта), план — [stage5-notifications.md](../plan/stage5-notifications.md).

## Назначение

Сервер сам сообщает о важном в Telegram (а с шагов 169–171 — почтой): события по правилам и отчёты по расписанию.
Входящих портов нет: Bot API вызывается встроенным `fetch`, обновления — long polling (ADR-0032, п. 1).

Что уже есть: настройки бота, клиент Bot API, состояние бота и проблемы health (шаг 159); получатели и опрос бота
(шаг 160); экран «Рассылки» — вкладки «Получатели» и «Бот», окно подключения с QR-кодом (шаг 161,
[client.md](client.md#раздел-рассылки-шаг-161)). Очередь доставки — 162, правила — 163–164.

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
  recipients/
    notification-recipients.repository.ts  таблица notification_recipients (все каналы)
    notification-recipients.service.ts     общие операции и подключение Telegram
    notification-recipients.controller.ts  /api/notification-recipients
    telegram-updates.handler.ts            TelegramUpdatesHandler — /start, /stop, /help, my_chat_member, миграция чата
    telegram-link-code.ts                  одноразовый код подключения: генерация, SHA-256, ссылка t.me
shared/src/messages/telegram.ts      TELEGRAM_MESSAGES — тексты бота
shared/src/schemas/notification-recipient.ts  схемы и NotificationRecipientItem
common/crypto/master-key-cipher.ts   MasterKeyCipher — общий шифр секретов от PIN_MASTER_KEY
testing/fake-telegram.ts             фейковый Telegram для тестов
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
`sendMessage(chatId: bigint, html, { disablePreview })`, `sendPhoto`, `sendDocument` (файлы — `FormData` с `Blob`).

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

- `TelegramBotView`: `configured`, `enabled`, `botUsername`, `proxyConfigured`, `status`, `lastErrorCode`, `lastOkAt`.
  **Ни токена, ни прокси.**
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
- `sendMessage`, `sendPhoto`, `sendDocument` — в `fake.sent` (метод, чат, текст или подпись, `parse_mode`, файл);
  все запросы — в `fake.calls`.
- `fake.failNext(fault, method?)`: `{ code: 429, retryAfter: 2 }`, `{ code: 403 }`, `{ code: 400 }` (chat not found),
  `{ code: 400, migrateToChatId }`, `{ code: 409 }`, `'drop'` — обрыв соединения без ответа.
- `fake.pendingFaults` — сколько отказов ещё не случилось (тест опроса ждёт, пока обрыв произойдёт).

## Получатели

Общая таблица всех каналов `notification_recipients` (ADR-0034, п. 1): правила (шаг 163) и рассылки отчётов (шаг 166)
ссылаются на получателя, не зная канала. Колонки канала необязательные, «какое поле у какого канала» держит CHECK
(`notification_recipients_telegram_*`): у Telegram задан `telegram_kind` (`private`/`group`), код есть ровно в
`pendingLink`, чата нет ровно в `unlinked` и `pendingLink`. Unique — `name`, `chat_id`, `link_code_hash`. Почта (`email`,
`pendingCode`) — шаг 170.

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

- `NotificationRecipientItem`: `id`, `name`, `channel`, `status`, `telegramKind`, `telegramTitle`, `telegramUsername`,
  `linkedAt`, `confirmedAt`, `codeExpiresAt` (только у `pendingLink`), `userId`, `userName`, `ruleCount`,
  `deliveryCount` (пока 0 — шаги 163, 166), `createdAt`, `updatedAt`. **Ни кода, ни хэша, ни `chat_id`.**
- `userId` — оператор системы, если получатель — он (для удобства, права это не меняет). `PUT` — полная замена: не
  передан — отметка снимается. Нет такого оператора — 400 `notificationRecipient.userNotFound` (`fieldErrors.userId`).
- Имя занято — 409 `notificationRecipient.nameTaken` (`fieldErrors.name`); нет получателя — 404
  `notificationRecipient.notFound`.
- Маршруты Telegram на получателе другого канала — 400 `notificationRecipient.wrongChannel`. Подтвердить и отклонить можно
  только `pendingConfirm`, иначе 409 `notificationRecipient.wrongState` (условие — в самом `UPDATE`: два оператора
  одновременно не подтвердят дважды).
- После подтверждения и отклонения — сообщение в чат **после коммита**; ошибка отправки операцию не откатывает. Пока
  напрямую через `TelegramClient` и только при включённом боте; шаг 162 переведёт на очередь.
- Аудит (право `notifications.view`, сущность — `entityType = notificationRecipient`): `created`, `updated`, `deleted`,
  `linkIssued` (новая ссылка без чата), `unlinked` (новая ссылка, прежний чат отвязан), `linked` и `lost` (`actor: null` —
  действие из Telegram; в `linked` — имя и @username из Telegram), `confirmed`, `rejected`, `botReplaced`. SSE —
  `notificationRecipient.*`; ключ клиента — шаг 161.
- Ограниченный режим лицензии: изменения — 403 `license.restricted`; чтение и опрос бота работают.

## Опрос бота

`TelegramPoller` — long polling (ADR-0032, п. 1), пока бот включён, настроен и токен читается текущим ключом.

- Запускается при старте и **перезапускается при сохранении настроек бота**; останавливается в `onModuleDestroy`
  (`AbortController` обрывает ждущий `getUpdates`). Перезапуски идут цепочкой — двух циклов не бывает.
- В тестах выключен (`TELEGRAM_POLLING_ENABLED` = `!config.isTest`), как фоновая работа с устройствами; тест включает
  его явно: `overrideProvider(TELEGRAM_POLLING_ENABLED).useValue(true)`, паузы укорачивает `TELEGRAM_POLL_DELAYS`.
- Цикл: `getUpdates(offset, 30, signal, ['message', 'my_chat_member'])`. `offset` — в памяти (после перезапуска процесса
  Telegram отдаст необработанное за 24 ч повторно — обработка идемпотентна: код одноразовый, переходы статусов —
  условием в `UPDATE`). У другого бота `offset` начинается с нуля.
- Ошибки: пауза 1 → 2 → 4 … → 60 с с разбросом ±20 %; удачный запрос сбрасывает счётчик. 409 «другой процесс опрашивает
  этого бота» — пауза 60 с и одна строка в логе до следующего удачного запроса. Сбой обработки одного обновления
  пишется в лог (номер обновления и имя ошибки, без текста) и не останавливает опрос.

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
- Тексты бота — `TELEGRAM_MESSAGES` (`shared/src/messages/telegram.ts`). Тексты входящих сообщений не логируются.
