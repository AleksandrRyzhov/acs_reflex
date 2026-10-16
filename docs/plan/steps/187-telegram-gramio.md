# Шаг 187. Telegram на gramio

**Этап:** 5, фаза S · **Зависит от:** [184] · **Тип:** серверный · **Вне плана** — **ждёт решения заказчика**
(2026-10-17): переходить ли вообще. Не начинать, пока в PROGRESS у шага стоит «ждёт решения».

## Цель

Клиент Bot API и разбор команд бота — на библиотеке `gramio` вместо своего `fetch`: типы всех методов Bot API из
`@gramio/types` (обновляются вместе с Bot API), обработчики команд, тесты обработчиков на `@gramio/test` без сети и
токена. Поведение для пользователя **не меняется**; очередь, темп и повторы остаются нашими (ADR-0035).

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 1, 2; [ADR-0035](../../adr/0035-durable-notification-delivery.md),
«Контекст» — почему не `@gramio/auto-retry`; [docs/modules/notifications.md](../../modules/notifications.md), «Безопасность
токена», «Клиент Bot API», «Опрос бота», «Фейковый Telegram».

## Зависимости (разрешены заказчиком 2026-10-17)

`gramio` **0.15.1**, `@gramio/test` **0.8.0** (dev) — точные версии, без `^`. Транзитивные (`debug`, `@gramio/types`,
`@gramio/files`, `@gramio/format`, `@gramio/composer`, `@gramio/contexts`, `@gramio/keyboards`,
`@gramio/callback-data`) фиксирует `bun.lock`. **`@gramio/auto-retry` не ставить** (ADR-0035, «Контекст»): дубли
сообщений.

## Что известно о gramio 0.15.1 (проверено по исходникам) и что с этим делать

| Свойство | Риск для нас | Что делать |
|---|---|---|
| `bot.start()` — встроенный опрос; ошибки — `console.error(error)` | ошибка `fetch` Bun содержит URL с **токеном** → в журнал | `bot.start()` **не вызывать**. Опрос — наш `TelegramPoller`, `bot.api.getUpdates`, обновление → `bot.updates.handleUpdate(update)` |
| Нет таймаута и отмены отдельного вызова | зависший запрос держит слот очереди | `api.fetchOptions` — объект с геттером `signal`, который на каждый вызов отдаёт свежий `AbortSignal.timeout(…)` (опросу — ещё и сигнал остановки). Проверить тестом; не работает — **остановиться** и описать |
| Исходная ошибка `fetch` и `TelegramError.params` | URL с токеном; тексты с ФИО и id чатов | обёртка над `bot.api` ловит всё и переводит в наш `TelegramApiError` (метод, вид, код, `retry_after`, `migrate_to_chat_id`) **без** `cause`; исходную ошибку не логировать |
| `response.json()` на ответ не-JSON (страница прокси) | `SyntaxError` вместо ошибки API | в обёртке → `TelegramApiError('api', HTTP-код)` |
| `debug` (`DEBUG=gramio:*`) печатает тела запросов и ответов | ФИО в журнале | `production.md`: переменную `DEBUG` с `gramio` не задавать; health-проблема не нужна |
| `JSON.stringify(params)` | `bigint` id чата не сериализуется | `chat_id` — строкой, как сейчас |
| Плагин `@gramio/format` ставится сам (`preRequest`) | — | безвреден: мы передаём `parse_mode: 'HTML'` и готовый `TelegramHtml` |
| Файлы — `MediaUpload.buffer(bytes, name)` из `@gramio/files` | — | в Bun уходит `FormData`, как сейчас |
| Прокси | — | `fetchOptions.proxy` (опция `fetch` Bun) |
| Адрес Bot API | тесты | `api.baseURL = \`${TELEGRAM_API_BASE}/bot\`` — фейковый Telegram работает без изменений |

## 1. Клиент — `telegram/telegram-client.ts`

`TelegramClient` сохраняет **публичный контракт** (`getMe`, `getUpdates`, `sendMessage`, `sendPhoto`,
`sendDocument`, `onOutcome`, `TelegramApiError`), внутри — `new Bot(token, { api: { baseURL, fetchOptions } })`.
Токен — в `#private`-поле обёртки; объект `Bot` наружу не отдаётся (его `options.token` виден при печати).
`TelegramTransport`, `TelegramBotService`, `TelegramBotState` не меняются.

## 2. Команды бота — `recipients/telegram-updates.handler.ts`

Разбор на обработчиках gramio: `bot.command('start' …)`, `bot.command('stop' …)`, `bot.command('help' …)`,
`bot.on('my_chat_member' …)`, миграция чата — `bot.on('message' …)` с `migrate_to_chat_id`. Логика и тексты — как в
таблице «Опрос бота». Ответы в чат — **через очередь** (`outbox.enqueue` с `telegramChat`), не `ctx.send`: темп и
журнал отправки общие. Команда другому боту в группе (`/start@other_bot`) — игнор, как сейчас.

## Тесты

- `telegram-updates.handler.spec.ts` на `@gramio/test` (`TelegramTestEnvironment`, `env.createUser`,
  `user.sendMessage('/start <код>')`): «/start с кодом — ждёт подтверждения и ответ в очередь»; «неверный код —
  ответ «ссылка устарела»»; «/stop активного — left»; «бот заблокирован — blocked»; «команда другому боту —
  игнор». БД — `createIsolatedPrisma`.
- `telegram-client.spec.ts` (фейковый Telegram по HTTP): прежние тесты зелёные без правки ожиданий; новые —
  «таймаут вызова срабатывает»; «остановка опроса прерывает ждущий getUpdates»; «ошибка сети не содержит токена ни в
  сообщении, ни в полях»; «ответ прокси не-JSON — ошибка api с HTTP-кодом».
- Все e2e Telegram (`telegram-bot`, `telegram-recipients`, `notification-router`, `system-triggers`,
  `report-deliveries`) — зелёные без изменения ожиданий.

## Ограничения

- `bot.start()`, вебхуки, `ctx.send` и плагины gramio, кроме встроенного `format`, — не использовать.
- Ни токена, ни текстов в логах (ADR-0032, п. 2) — тест на подстроку токена в выводе.

## После

- `docs/modules/notifications.md` — «Клиент Bot API», «Опрос бота»; ADR-0032, п. 1 — «Bot API через `gramio` (шаг
  187)»; `docs/production.md` — про `DEBUG`.
- `[x]` в PROGRESS, заметка, коммит.
