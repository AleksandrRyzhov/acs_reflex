# Шаг 160. Получатели: общая таблица каналов, подключение Telegram, опрос бота

**Этап:** 5, фаза S · **Зависит от:** [159] · **Тип:** серверный

## Цель

Администратор создаёт получателя («Директор», «Охрана — группа») и получает одноразовую ссылку. Человек открывает её
в Telegram и жмёт «Start» (или добавляет бота в группу) — сервер узнаёт чат и ждёт подтверждения администратора.
Бот реагирует на исключение из группы, блокировку, `/stop`.

Получатели хранятся в **общей** таблице с колонкой канала: почта (шаги 169–171) добавит свой канал, ничего не
переделывая в правилах и рассылках ([ADR-0034](../../adr/0034-email-notifications.md), п. 1).

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 1, 3, 7, 8; [ADR-0034](../../adr/0034-email-notifications.md),
п. 1; модель — [этап 5](../stage5-notifications.md#модель-данных).

## 1. Таблица `notification_recipients`

По модели этапа — **общие колонки и колонки Telegram**; колонки почты (`email`, `email_code_*`) добавит шаг 170.
CHECK (руками в `migration.sql`):

- `channel IN ('telegram')` — шаг 170 заменит на `IN ('telegram', 'email')`;
- `status IN ('unlinked', 'pendingLink', 'pendingConfirm', 'active', 'blocked', 'left')` — шаг 170 добавит `pendingCode`;
- для `channel = 'telegram'`: `telegram_kind IN ('private', 'group')`; `(status = 'pendingLink') = (link_code_hash IS
  NOT NULL)`; `(status IN ('unlinked', 'pendingLink')) = (chat_id IS NULL)`; `link_code_hash` — 64 hex-символа.

Unique — `name`, `chat_id`, `link_code_hash`. Модель Prisma — `NotificationRecipient`; поля каналов —
необязательные, а «какое поле у какого канала» держит CHECK.

## 2. Код подключения Telegram

- 20 символов base32 Крокфорда из 100 случайных бит (`randomBytes`); в БД — `sha256` hex; срок — 15 минут.
- Открытый код отдаётся **только** в ответе создания и перевыпуска, вместе со ссылкой: личный —
  `https://t.me/<bot_username>?start=<код>`, группа — `?startgroup=<код>`. Нет `bot_username` (бот не настроен) —
  `telegram.botNotConfigured`.

## 3. API — `modules/notifications/recipients/`

Общие маршруты — для любого канала; создание и подключение — свои у канала (почта — шаг 170).

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /notification-recipients` | `notifications.view` | — | `NotificationRecipientItem[]` |
| `PUT /notification-recipients/:id` | `notifications.manage` | `{ name, userId? }` | `NotificationRecipientItem` |
| `DELETE /notification-recipients/:id` | `notifications.manage` | — | 204 |
| `POST /notification-recipients/telegram` | `notifications.manage` | `{ name, kind, userId? }` | `{ recipient, link: { url, expiresAt } }` |
| `POST /notification-recipients/:id/telegram-link` | `notifications.manage` | — | `{ recipient, link }` — новый код; у активного — сначала отвязка (`chat_id` очищается) |
| `POST /notification-recipients/:id/telegram-confirm` | `notifications.manage` | — | `NotificationRecipientItem` (`pendingConfirm` → `active`) |
| `POST /notification-recipients/:id/telegram-reject` | `notifications.manage` | — | `NotificationRecipientItem` (`pendingConfirm` → `unlinked`) |

- `NotificationRecipientItem`: id, имя, **канал**, вид чата, статус, `telegramTitle`, `telegramUsername`, `linkedAt`,
  `confirmedAt`, `codeExpiresAt` (у `pendingLink`), оператор (`userId`, имя), число правил и рассылок, где он есть
  (появятся в шагах 163, 166 — пока 0). Ни кода, ни хэша, ни `chat_id` клиенту не нужно — **не отдавать**.
- Маршруты Telegram на получателе другого канала — `notificationRecipient.wrongChannel` (400).
- Подтвердить можно только `pendingConfirm`; иначе `notificationRecipient.wrongState`.
- После подтверждения и отклонения — сообщение в чат (после коммита, ошибка отправки не откатывает операцию): «Чат
  подключён к СКУД «Рефлекс»» / «Подключение отклонено». Отправка — пока напрямую через `TelegramClient`; шаг 162
  переведёт на очередь.
- Аудит: `notificationRecipient.created/updated/deleted/linked/confirmed/rejected/lost` (у `linked` и `lost` —
  `actor: null`, это действие из Telegram). В шаблоне `linked` — имя и @username из Telegram.
- SSE: `notificationRecipient.*` → ключ списка (оператор видит «ждёт подтверждения» сразу).

## 4. Опрос обновлений — `TelegramPoller`

- Работает, пока бот включён и настроен; перезапускается при сохранении настроек бота; останавливается в
  `onModuleDestroy` (`AbortController`). В тестах фон выключен, как у устройств, — включается явно.
- Цикл: `getUpdates(offset, 30, signal)`, `allowed_updates: ['message', 'my_chat_member']`; `offset` — в памяти
  (после перезапуска Telegram отдаст необработанное за 24 ч — обработка идемпотентна: код одноразовый). Ошибки —
  пауза 1 → 2 → … → 60 с с разбросом; 409 «другой процесс опрашивает» — пауза 60 с и запись в лог один раз.
- Обработка — по одному обновлению, по порядку:
  - **`/start <код>`** (в личке; в группе — `/start@<бот> <код>`): найти по `sha256(код)` получателя в `pendingLink` с
    неистёкшим сроком → `chat_id`, вид по типу чата (`private` / `group`/`supergroup` → `group`), название чата или
    имя пользователя, `@username`, `linked_at`, код стереть, статус `pendingConfirm`, аудит `linked`. Ответ: «Запрос
    отправлен, дождитесь подтверждения администратора». Этот чат уже у другого получателя — ответ «Чат уже подключён»
    и ничего не менять.
  - Неверный или истёкший код — ответ «Ссылка устарела или неверна — попросите новую у администратора системы». Не
    больше 5 ответов на чат в час (счётчик в памяти), дальше — молчать.
  - **`/stop`** от активного получателя — статус `left`, аудит `lost`, ответ «Рассылка остановлена».
  - **`/help`** — короткая справка (что это за бот, что делать).
  - **`my_chat_member`**: бота исключили из группы / пользователь заблокировал → `left` / `blocked`, аудит `lost`.
  - **`message.migrate_to_chat_id`** (группа стала супергруппой) — заменить `chat_id`.
  - Всё остальное — молча игнорировать. Тексты сообщений не логировать.
- Тексты бота — словарь `shared/src/messages/telegram.ts` (`TELEGRAM_MESSAGES`), сервер берёт оттуда.

## 5. Смена бота

`PUT /telegram/bot` (шаг 159): новый `bot_id` отличается от сохранённого → в той же транзакции все получатели
Telegram с чатом → `unlinked`, `chat_id = NULL`; аудит — одной записью с числом. Чужой бот не может писать в чаты,
которые его не запускали (ADR-0032, «Последствия»).

## Тесты

`telegram-recipients.e2e.spec.ts` (фейковый Telegram, опрос включён в тесте):

- «создание даёт ссылку с кодом, в БД только хэш»;
- «/start с кодом → pendingConfirm с @username, аудит linked»;
- «истёкший код — ответ про устаревшую ссылку, статус не меняется»;
- «шестой неверный код за час — без ответа»;
- «подтверждение → active и сообщение в чат; подтвердить active — 409»;
- «отклонение → unlinked»;
- «/start@бот в группе → вид group»;
- «чат уже у другого получателя — не перепривязывается»;
- «исключение из группы → left; блокировка → blocked»;
- «migrate_to_chat_id меняет chat_id»;
- «/stop → left»;
- «смена бота → все получатели Telegram unlinked»;
- «ответ API не содержит кода (кроме создания), хэша и chat_id»;
- «ошибка сети в опросе — пауза и продолжение» (фейк обрывает соединение один раз);
- «CHECK: получатель Telegram в pendingLink без кода — отказ БД» (`expectRejects`).

## Ограничения

- Рассылок по событиям нет — шаги 163–164. UI — 161. Почта — 169–171.

## После

- `docs/modules/notifications.md` — получатели, каналы, жизненный цикл Telegram (диаграмма состояний `mermaid`), опрос.
- `[x]` в PROGRESS, заметка, коммит.
