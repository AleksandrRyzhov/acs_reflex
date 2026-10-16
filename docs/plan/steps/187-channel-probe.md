# Шаг 187. Проверка связи канала и досылка накопленного

**Этап:** 5, фаза S · **Зависит от:** [186] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

Канал на паузе (шаг 186) не долбит сервер сообщениями: когда пауза истекла, система делает лёгкую **проверку
связи**. Связь есть — канал «на связи», и всё накопленное уходит сразу, в обычном темпе. У Telegram связь видна ещё
и по опросу бота: интернет вернулся — Telegram досылается в пределах минуты без чьих-либо действий.

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 7; шаг 186; `delivery/notification-outbox.ts`
(`ChannelState`, `drain`); `telegram/telegram-poller.ts`; `telegram/telegram-bot.service.ts` (`activeClient`);
`mail/mail-settings.service.ts` (`activeSender`), `mail/mail-sender.ts` (`verify`).

## 1. `NotificationTransport.probe()`

```ts
interface NotificationTransport {
  // …как было
  /** Лёгкая проверка, что канал отвечает. Нет связи — бросает DeliveryError; канал выключен — rejected. */
  probe(): Promise<void>;
}
```

- **Telegram**: `getMe` клиентом сохранённого включённого бота (`activeClient()`; `onOutcome` обновит
  `TelegramBotState`). Нет клиента — `DeliveryError.rejected('channelOff')`. Ошибку перевести тем же `classify`.
- **Почта**: `activeSender()?.verify()`; нет отправителя — `rejected('mailOff')`; ошибка — `classifySmtpError`.
- Подставной транспорт тестов — `probe` по сценарию (как `fail`).

## 2. Состояние канала в очереди

`ChannelState` дополнить: `since: number | null` (начало паузы), `lastErrorCode: string | null`,
`probing: Promise<void> | null`.

- В паузе сообщения канала не уходят (как в 186). Цикл `drain`, упёршийся в паузу канала, вместо сна до
  `pausedUntil` зовёт `ensureProbe(channel)` и ждёт её.
- `ensureProbe` — **одна** проверка на канал одновременно (`probing`): дождаться `pausedUntil`, `transport.probe()`;
  удалась — `markChannelUp(channel)`; `channelUnavailable` — пауза следующей длины; `rejected` — пауза следующей
  длины, `lastErrorCode = код`.
- **`markChannelUp(channel)`** (публичный): `pausedUntil = 0`, `failures = 0`, `since = null`; у всех очередей канала
  сбросить `notBefore` сообщений (адресные отсрочки — связь вернулась, повторить сразу) — **кроме**
  `queue.pausedUntil` от `rateLimited`, который ещё не истёк (его требует Telegram). Разбудить спящие циклы канала
  (`queue.interrupt?.abort()` из шага 185 — прерывает паузу).
- Вызывают `markChannelUp`: удачная проверка; удачная отправка (если канал был на паузе); **удачный `getUpdates`**
  опроса бота.

## 3. Опрос бота — `telegram/telegram-poller.ts`

После удачного `getUpdates`: `outbox.markChannelUp('telegram')`, но только если канал на паузе (метод очереди
`isPaused(channel)`), — без работы на каждый опрос. Опросчику нужна очередь в зависимостях (циклической зависимости
нет: очередь не знает опросчика).

## Тесты

- `notification-outbox.spec.ts`: «пауза истекла — проверка связи, а не сообщение»; «проверка удалась — вся очередь
  канала уходит в темпе»; «проверка не удалась — пауза растёт, сообщений не было»; «одна проверка на канал, сколько
  бы получателей ни ждало»; «markChannelUp снимает адресные отсрочки»; «пауза по retry_after не сбрасывается
  восстановлением связи».
- `telegram-transport.spec.ts`: «probe — getMe; бот выключен — channelOff».
- Почта (`mail-delivery.e2e.spec.ts`, фейковый SMTP): «почтовый сервер вернулся — письма ушли после проверки связи»
  (`fake.failNext('EHLO', 'drop')`, затем без отказа).
- e2e опроса (`telegram-recipients.e2e.spec.ts` или новый, `TELEGRAM_POLLING_ENABLED = true`): «удачный опрос снимает
  паузу канала Telegram».

## Подсказки исполнителю

- Не превращай проверку в отправку сообщения: только `getMe` / вход SMTP.
- Состояние гонки: пока шла проверка, пришло новое сообщение — оно просто ждёт в очереди; после `markChannelUp`
  уйдёт вместе с остальными.
- Виртуальные часы: пауза канала 60 с → `clock.advance(60_000)` → проверка → сообщения.

## Готово, когда

- `bun run test`, `bun run typecheck` — зелёные; проверка кириллицы — пусто.
- `docs/modules/notifications.md` — «Очередь доставки»: состояние канала, проверка связи, досылка; «Опрос бота» —
  признак связи.
- `[x]` у 187, заметка, коммит «Шаг 187: …».
