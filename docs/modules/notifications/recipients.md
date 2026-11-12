# Модуль notifications — получатели

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Получатели

Общая таблица всех каналов `notification_recipients` (ADR-0034, п. 1): правила и рассылки отчётов
ссылаются на получателя, не зная канала. Колонки канала необязательные, «какое поле у какого канала» держит CHECK
(`notification_recipients_telegram_*`): у Telegram задан `telegram_kind` (`private`/`group`), код есть ровно в
`pendingLink`, чата нет ровно в `unlinked` и `pendingLink`. Unique — `name`, `chat_id`, `link_code_hash`. Почта
(`notification_recipients_email_*`): адрес задан, колонок Telegram нет, статусы `pendingCode` / `active` /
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
| `POST /api/notification-recipients/:id/test` | `notifications.manage` | — | 202 — «Проверка связи с СКУД «Рефлекс»» через очередь; почте — письмом |

- `NotificationRecipientItem`: `id`, `name`, `channel`, `status`, `telegramKind`, `telegramTitle`, `telegramUsername`,
  `linkedAt`, `confirmedAt`, `codeExpiresAt` (у `pendingLink` — ссылки, у `pendingCode` — кода из письма), `email`
  (адрес виден — администратору он нужен), `codeAttemptsLeft` (только `pendingCode`), `userId`, `userName`, `ruleCount` (в скольких правилах),
  `deliveryCount` (в скольких рассылках отчётов), `createdAt`, `updatedAt`. **Ни кода, ни хэша, ни `chat_id`.**
- `userId` — оператор системы, если получатель — он (для удобства, права это не меняет). `PUT` — полная замена: не
  передан — отметка снимается. Нет такого оператора — 400 `notificationRecipient.userNotFound` (`fieldErrors.userId`).
- Имя занято — 409 `notificationRecipient.nameTaken` (`fieldErrors.name`); нет получателя — 404
  `notificationRecipient.notFound`.
- Маршруты Telegram на получателе другого канала — 400 `notificationRecipient.wrongChannel`. Подтвердить и отклонить можно
  только `pendingConfirm`, иначе 409 `notificationRecipient.wrongState` (условие — в самом `UPDATE`: два оператора
  одновременно не подтвердят дважды).
- После подтверждения и отклонения — сообщение в чат **после коммита**, через очередь доставки прямо в чат
  (после отклонения чат уже не получатель); ошибка отправки операцию не откатывает — она в журнале отправки.
- Проверка связи: нет получателя — 404; получатель не `active` — 202, а очередь выбросит сообщение с записью
  «получатель не активен». В ограниченном режиме лицензии закрыта, как остальные `POST` раздела.
- Аудит (право `notifications.view`, сущность — `entityType = notificationRecipient`): `created`, `updated`, `deleted`,
  `linkIssued` (новая ссылка без чата), `unlinked` (новая ссылка, прежний чат отвязан), `linked` и `lost` (`actor: null` —
  действие из Telegram; в `linked` — имя и @username из Telegram), `confirmed` (чат или адрес почты), `rejected`,
  `botReplaced`; почта — `created` + `codeSent` (с адресом), `codeSent`, `emailChanged`, `confirmed`, `lost`
  («почтовый сервер ответил, что такого адреса нет»). Кода в записях нет никогда. SSE —
  `notificationRecipient.*`; ключ клиента — `queryKeys.notifications.recipients`.
- Ограниченный режим лицензии: изменения — 403 `license.restricted`; чтение и опрос бота работают.
- Удаление получателя убирает его из правил (`Cascade`); правило без получателей остаётся.
