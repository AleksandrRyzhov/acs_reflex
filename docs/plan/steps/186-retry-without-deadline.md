# Шаг 186. Повторы без срока: адресные и канальные ошибки

**Этап:** 5, фаза S · **Зависит от:** [185] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

Сообщение больше не выбрасывается «по возрасту»: оно ждёт, пока не уйдёт. Ошибки делятся на **адресные** (беда
одного получателя — отсрочка только его) и **канальные** (нет связи с Telegram или почтовым сервером — пауза всего
канала, которая растёт). Сообщение, ушедшее позже 5 минут после постановки, получает пометку «⏱ доставлено с
задержкой». Проверка связи и досылка — следующий шаг (187).

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 5, 6; `delivery/delivery-types.ts`,
`delivery/notification-outbox.ts` (`failed`, `postpone`), `telegram/telegram-transport.ts` (`classify`),
`mail/classify-smtp-error.ts`, `telegram/html.ts` (`renderTelegram`), `mail/mail-render.ts` (`renderEmail`);
[docs/modules/notifications.md](../../modules/notifications.md), таблицы классов ошибок.

## 1. Классы — `delivery/delivery-types.ts`

| Класс | Было | Стало |
|---|---|---|
| `rateLimited(retryAfterMs)` | пауза получателя | без изменений |
| `temporary` | 2 → 60 с, предел по возрасту | отсрочка **получателя** 2 с → ×2 → **30 мин**, без предела возраста |
| `channelDown` | пауза канала 60 с | **переименовать** в `channelUnavailable`: пауза канала 1 → 2 → 4 … → 30 мин с разбросом ±20 % |
| остальные | — | без изменений |

Константы в `notification-outbox.ts`: `TEMPORARY_RETRY_MAX_MS = 30 * 60_000`; `CHANNEL_PAUSE_FIRST_MS = 60_000`,
`CHANNEL_PAUSE_MAX_MS = 30 * 60_000`, `CHANNEL_PAUSE_JITTER = 0.2`; удалить `RETRY_AGE_LIMIT_MS` и
`CHANNEL_DOWN_PAUSE_MS`. Код `expired` — удалить из `DeliveryErrorCode` (shared) и из словаря журнала
(`ui.ts`, причины журнала); `channelDown` → `channelUnavailable` там же, текст «нет связи с сервером канала».

## 2. Очередь

- `postpone`: без проверки возраста; `failures` растёт, отсрочка `min(30 мин, 2 с · 2^failures)`.
- `ChannelState`: поле `failures` (подряд канальных ошибок). `channelUnavailable` → `pausedUntil = now +
  пауза(failures)`, `failures += 1`, сообщение — обратно в очередь (`retry`). Удачная отправка канала →
  `failures = 0`.
- Пауза канала: `min(CHANNEL_PAUSE_MAX_MS, CHANNEL_PAUSE_FIRST_MS · 2^(failures))`, умноженная на случайное
  `1 ± 0.2`. Функция отдельно и экспортом (`channelPauseMs(failures, random)`) — тест без случайности.
- Запись журнала `retrying` с `channelUnavailable` — **одна на переход канала в паузу**, а не на каждое сообщение
  (в паузе сообщения и так не отправляются).

## 3. Транспорты

- **Telegram** (`classify`): сеть, таймаут, 5xx → `channelUnavailable`; 401 → `channelUnavailable` (и
  `this.client = null`, как было). Остальное — как было.
- **Почта** (`classifySmtpError`): сеть, DNS, обрыв, таймаут, 421, отказ входа (530/534/535, `EAUTH`), сертификат →
  `channelUnavailable` (у отказа входа и сертификата статус почты `error` и health — как было); 450, 451, 452 и прочие
  4xx → `temporary`; 5xx — как было.

## 4. «Доставлено с задержкой»

- `NOTIFICATION_MESSAGES.delayed` = «доставлено с задержкой» (`shared/src/messages/notifications.ts`).
- `renderTelegram(content, { delayed })` и `renderEmail(content, { …, delayed })`: при `delayed` — строка
  `⏱ доставлено с задержкой` последней (в Telegram — после «с опозданием», в письме — над подвалом).
- Транспорт вычисляет `delayed = clock.now() - message.createdAt > DELAYED_AFTER_MS` (5 мин, константа в
  `delivery-types.ts`).

## Тесты

- `notification-outbox.spec.ts`: «temporary — отсрочки 2 с … 30 мин без предела срока» (вместо «… и выброс по пределу
  приоритета»: через 3 ч сообщение всё ещё ждёт и уходит, когда транспорт ответит); «channelUnavailable — пауза
  канала растёт 1, 2, 4 … 30 мин» (вместо «channelDown — …»); «другой канал работает, пока этот на паузе»; «одна
  запись журнала на переход в паузу»; «удачная отправка обнуляет счёт пауз».
- `channelPauseMs` — unit: 0 → 60 с, 5 → 30 мин (предел), разброс в пределах ±20 %.
- `telegram-transport.spec.ts`: «сеть, таймаут и 5xx → channelUnavailable»; «401 → channelUnavailable и новый клиент».
- `classify-smtp-error.spec.ts`: «421 и отказ входа → channelUnavailable»; «452 → temporary».
- `html.spec.ts`, `mail-render.spec.ts`: «пометка «доставлено с задержкой»».

## Подсказки исполнителю

- Поиск по проекту `channelDown` и `expired` (в рассылках) — переименовать или удалить **везде**, включая тесты и
  словари клиента; `bun run typecheck` покажет пропущенное.
- Ожидания существующих тестов про 60 с паузы канала — заменить на новые значения, а не ослаблять.

## Готово, когда

- `bun run test`, `bun run typecheck` — зелёные; проверка кириллицы — пусто.
- `docs/modules/notifications.md` — таблицы классов (очередь, Telegram, почта), без «предела по возрасту»;
  `docs/adr/0034-email-notifications.md`, п. 8 — уже помечен «заменено ADR-0035», проверь.
- `[x]` у 186, заметка, коммит «Шаг 186: …».
