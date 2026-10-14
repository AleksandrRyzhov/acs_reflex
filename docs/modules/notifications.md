# Рассылки: notifications

`packages/server/src/modules/notifications/` · Решения — [ADR-0032](../adr/0032-telegram-notifications.md) (Telegram)
и [ADR-0034](../adr/0034-email-notifications.md) (почта), план — [stage5-notifications.md](../plan/stage5-notifications.md).

## Назначение

Сервер сам сообщает о важном в Telegram (а с шагов 169–171 — почтой): события по правилам и отчёты по расписанию.
Входящих портов нет: Bot API вызывается встроенным `fetch`, обновления — long polling (ADR-0032, п. 1).

Что уже есть (шаг 159): настройки бота, клиент Bot API, состояние бота и проблемы health. Получатели и опрос бота —
шаг 160, очередь доставки — 162, правила — 163–164, экран — 161.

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
  портит статус работающего бота.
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
  `telegram.unreachable`. Сохраняются `bot_id` и `bot_username`; что делать с получателями при смене бота — шаг 160.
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
