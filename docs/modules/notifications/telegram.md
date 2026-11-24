# Модуль notifications — Telegram: токен, клиент Bot API, состояние, API бота, опрос

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Безопасность токена

- **Токен — секрет** (ADR-0032, п. 2): в `telegram_bot.token_*` шифром AES-256-GCM. `MasterKeyCipher(PIN_MASTER_KEY,
  'telegram')`: ключ — HKDF `reflex/telegram/v1`, отпечаток ключа — отдельным `info` (`reflex/telegram/key-id/v1`), AAD —
  `telegram-bot` + отпечаток. Адрес прокси (в нём бывает пароль) — так же, в `proxy_*`. CHECK: четыре колонки шифра —
  все или ни одной, для токена и прокси отдельно; включённый бот — только с токеном; строка одна (`id = 1`).
- `MasterKeyCipher` — образец `DeviceSecretCipher` с назначением параметром. `DeviceSecretCipher` — отдельно: у него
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
инлайн-кнопки. `button` — одна кнопка `{ text, callback_data }` под текстом. Тексты — только `TelegramHtml`: строку с неэкранированным именем передать нельзя.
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

`lastOkAt` — последний удачный вызов с запуска. Health ([devices](../devices/health.md#health)): `telegram.unreachable` — бот
включён, а успешного вызова нет 15 минут с первой неудачи подряд (ADR-0032, п. 10); `telegram.keyMismatch`. Без имён и
токенов.

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/telegram/bot` | `notifications.view` | — | `TelegramBotView` |
| `PUT /api/telegram/bot` | `notifications.manage` | `saveTelegramBotSchema` | `TelegramBotView` |
| `POST /api/telegram/bot/check` | `notifications.manage` | — | `TelegramBotView` — `getMe` сейчас |

- `TelegramBotView`: `configured`, `enabled`, `botUsername`, `proxyConfigured`, `status`, `lastErrorCode`, `lastOkAt`,
  `delivery` — `{ sent, failed, dropped, queued }` канала Telegram с запуска сервера. **Ни токена, ни прокси.**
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
- Аудит `telegram.botSaved` (право `notifications.view`), SSE — `telegram.*`; ключ клиента —
  `queryKeys.notifications.bot`.
- Ограниченный режим лицензии: `PUT` и `check` — 403 `license.restricted` (`@AllowInRestrictedMode` не ставится);
  чтение открыто. Рассылка в нём работает (ADR-0032, п. 9).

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
- **Признак связи**: удачный `getUpdates` при канале Telegram на паузе в очереди доставки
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
  чате заголовок — жирный. Ответы уходят **через очередь доставки** (`priority: normal`, источник `system`),
  прямо в чат: у неверного кода и справки получателя нет. Тексты входящих сообщений не логируются.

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
