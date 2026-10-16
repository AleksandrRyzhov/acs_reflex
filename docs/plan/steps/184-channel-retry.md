# Шаг 184. Повторы без срока, пауза канала и «Отправить сейчас»

**Этап:** 5, фаза S · **Зависит от:** [183] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

Нет связи — система не долбит Telegram и почтовый сервер каждым сообщением, а ставит канал на паузу, которая растёт;
связь вернулась — сама замечает это и досылает всё накопленное. Администратор может не ждать: «Отправить сейчас».
Срока у сообщения нет — оно ждёт, пока не уйдёт.

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 5–8; [docs/modules/notifications.md](../../modules/notifications.md),
«Очередь доставки», «Транспорт Telegram», «Транспорт почты», «Классы ошибок», «Опрос бота».

## 1. Классы ошибок — `delivery/delivery-types.ts`

| Класс | Было | Стало |
|---|---|---|
| `rateLimited(retryAfterMs)` | пауза получателя | без изменений |
| `temporary` | 2 → 60 с, предел по возрасту | **адресная**: отсрочка получателя 2 с → ×2 → 30 мин, **без предела** |
| `channelDown` | пауза канала 60 с | заменить на `channelUnavailable`: пауза канала растёт 1 → 2 → 4 … → 30 мин, ±20 % |
| `recipientGone`, `recipientMoved`, `rejected` | — | без изменений |

`RETRY_AGE_LIMIT_MS` и код `expired` — удалить (из `DeliveryErrorCode` в shared — тоже, вместе с текстом словаря).

## 2. Классификация в транспортах

- **Telegram** (`telegram-transport.ts`): сеть, таймаут, 5xx, 401 → `channelUnavailable` (401 — ещё и сброс клиента,
  как раньше); 429 → `rateLimited`; 403, 400 `chat not found`, миграция, «can't parse entities» — как раньше.
- **Почта** (`classify-smtp-error.ts`): сеть, DNS, таймаут, 421, отказ входа (530/534/535, `EAUTH`), сертификат →
  `channelUnavailable` (у отказа входа и сертификата — статус `error` и health как раньше); 450, 451, 452 и прочие
  4xx → `temporary`; 5xx — как раньше.
- Таблицы классов в `docs/modules/notifications.md` — переписать.

## 3. Проверка связи — `NotificationTransport.probe()`

```ts
interface NotificationTransport {
  // …как было
  /** Лёгкая проверка, что канал отвечает: true — на связи; бросает DeliveryError с классом. */
  probe(): Promise<void>;
}
```

- Telegram — `getMe` клиентом сохранённого бота (`onOutcome` обновляет `TelegramBotState`); почта —
  `MailSender.verify()` текущего отправителя (`onOutcome` обновляет `MailState`). Канал выключен или не настроен —
  `rejected('channelOff' | 'mailOff')`.

## 4. Состояние канала в очереди

`ChannelState` дополняется: `state` (`ok` / `paused` / `off`), `since` (начало паузы), `failures`, `nextAttemptAt`,
`lastErrorCode`.

- `channelUnavailable` → `paused`; `nextAttemptAt = now + пауза(failures)`; сообщение возвращается в голову очереди
  получателя (запись `retrying` — **одна на переход в паузу**, а не на каждое сообщение).
- Пока `paused` — сообщения канала не уходят. Наступил `nextAttemptAt` — `probe()`: удалась — **канал на связи**
  (п. 5); не удалась — пауза следующей длины.
- **Канал на связи** (`markChannelUp(channel)`): `state = ok`, `failures = 0`, у всех очередей канала сбрасываются
  `notBefore` и пауза — **кроме** паузы `rateLimited`, у которой `retry_after` ещё не истёк (её требует Telegram).
  Вызывают: удачная проверка, удачная отправка, **удачный `getUpdates` опроса бота** (`TelegramPoller` →
  `outbox.markChannelUp('telegram')`, только если канал на паузе — без лишней работы на каждый опрос).
- `temporary` (адресная) паузу канала не трогает.
- Ни одно сообщение не выбрасывается по возрасту. Отправлено позже 5 мин после `createdAt` — транспорт добавляет
  строку «⏱ доставлено с задержкой» (`NOTIFICATION_MESSAGES.delayed`; Telegram — в конец, письмо — над подвалом).

## 5. API

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /api/notifications/channels` | `notifications.view` | `DeliveryChannelState[]` |
| `POST /api/notifications/channels/:channel/retry` | `notifications.manage` | `DeliveryChannelState` после проверки |

- `DeliveryChannelState` (`shared/src/notifications/delivery.ts`): `channel`, `state`, `since`, `nextAttemptAt`,
  `lastErrorCode`, `queued`, `oldestQueuedAt`. Схема пути — Zod из shared (`telegram` / `email`).
- `retry`: проверка связи **сейчас** (не ждёт `nextAttemptAt`) и сброс адресных отсрочек канала; удалась — очередь
  уходит; нет — канал на паузе следующей длины, ответ 200 с `state: paused` (не ошибка запроса). Канал выключен или
  не настроен — 409 `notifications.channelOff` (новый код в `shared/src/errors/codes.ts`). Повторное нажатие чаще раза в 5 с — без новой проверки, текущее
  состояние.
- `@AllowInRestrictedMode`: не настройка (ADR-0035, п. 8). Аудита нет. Маршрут — `@RequirePermissions`, правка
  закрытого списка матричного теста не нужна.
- Health `telegram.unreachable` (15 мин) и `mail.unreachable` (30 мин) — без изменений.

## Тесты

- `notification-outbox.spec.ts` (подставной транспорт, виртуальные часы): «temporary — отсрочки 2 с … 30 мин без
  предела срока»; «channelUnavailable — пауза канала растёт 1, 2, 4 … 30 мин»; «пауза истекла — проверка связи, а не
  сообщение»; «проверка удалась — вся очередь канала уходит в темпе»; «удачная отправка снимает паузу»; «пауза по
  retry_after не сбрасывается восстановлением связи»; «другой канал работает, пока этот на паузе»; «одна запись
  журнала на переход в паузу»; «сообщение позже 5 мин — с пометкой «доставлено с задержкой»».
- `telegram-transport.spec.ts`: «сеть, таймаут и 5xx → channelUnavailable»; «401 → channelUnavailable и новый клиент».
- `classify-smtp-error.spec.ts`: «421 и отказ входа → channelUnavailable»; «452 → temporary».
- `telegram-poller` (e2e, фейковый Telegram): «удачный опрос снимает паузу канала Telegram».
- `notification-channels.e2e.spec.ts`: «retry: проверка сразу и досылка очереди»; «retry без связи — 200 и paused»;
  «retry выключенного канала — 409»; «retry чаще раза в 5 с — без новой проверки»; «retry работает в ограниченном
  режиме»; «GET channels — очередь и самое старое сообщение».

## Ограничения

- Проверка связи — только `getMe` / вход SMTP, не письмо и не сообщение.
- Пауза по `retry_after` Telegram не сокращается ничем.

## После

- `docs/modules/notifications.md` — классы ошибок, состояние канала, проверка связи, API; ADR-0034 п. 8 —
  пометка «сроки заменены ADR-0035».
- `[x]` в PROGRESS, заметка, коммит.
