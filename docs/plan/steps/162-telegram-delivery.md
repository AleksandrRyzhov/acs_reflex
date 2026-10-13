# Шаг 162. Очередь доставки и транспорт Telegram

**Этап:** 5, фаза S · **Зависит от:** [160] · **Тип:** серверный

## Цель

Все сообщения — и Telegram, и (с шага 170) письма — уходят через **одну** очередь в памяти. Сообщение собирается
один раз без разметки канала (`NotificationContent`); канал сам превращает его в свой вид. На этом шаге — очередь и
транспорт Telegram: лимиты, повторы, порядок внутри чата, блокировка, перевод группы в супергруппу, журнал отправки.

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 4, 7; [ADR-0034](../../adr/0034-email-notifications.md),
п. 2, 3.

## 1. Содержимое без канала — `shared/src/notifications/content.ts`

```ts
export interface NotificationContent {
  readonly icon: string;                 // эмодзи: 🟢 ⛔ 🚨 …
  readonly title: string;                // «Иванов Иван Иванович пришёл» — простой текст
  readonly lines: readonly string[];     // «Главный вход · Снаружи → Офис», «08:57, 13 октября»
  readonly at: string;                   // ISO-момент события
  readonly late: boolean;                // «с опозданием» (событие пришло позже)
  readonly priority: 'alarm' | 'normal' | 'bulk';
  readonly trigger: string | null;       // ключ каталога триггеров; null — системное, тест, отчёт
}
```

- Только **простой текст** — экранирует транспорт. Тексты собираются из словарей (`TELEGRAM_MESSAGES` переименуй в
  `NOTIFICATION_MESSAGES`, `shared/src/messages/notifications.ts`, — тексты общие для каналов).
- Вложения — не в `content`, а в сообщении очереди (п. 3): кадр и документ — байты, их в shared не тащим.

## 2. Безопасный HTML Telegram — `modules/notifications/telegram/html.ts`

- `tgHtml` — шаблонная функция: ``tgHtml`<b>${fio}</b> · ${door}` `` экранирует **каждую** подстановку (`&`, `<`,
  `>`, `"`), разметка шаблона остаётся. Возвращает брендированный тип `TelegramHtml`; `TelegramClient.send*` принимает
  только его — строку с неэкранированным именем передать нельзя (ошибка компиляции).
- Вложение готового `TelegramHtml` в другой шаблон — без повторного экранирования.
- `renderTelegram(content): TelegramHtml` — значок и **жирный** заголовок первой строкой, строки ниже, «⏱ с
  опозданием» при `late`.

## 3. Очередь — `modules/notifications/delivery/notification-outbox.ts`

```ts
export interface OutgoingNotification {
  readonly recipientId: string;
  readonly content: NotificationContent;
  readonly photo?: () => Promise<Uint8Array | null>;   // ленивая загрузка кадра
  readonly document?: { name: string; mime: string; bytes: Uint8Array };
  readonly source: { kind: 'rule' | 'delivery' | 'system' | 'test'; id?: string; label: string };
  readonly createdAt: Date;
}
export interface NotificationTransport {
  readonly channel: 'telegram' | 'email';
  /** Отправить одно сообщение; бросает DeliveryError с классом ошибки. */
  send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void>;
  /** Минимальный интервал между сообщениями одному получателю (мс) и сколько одновременно в полёте всего. */
  pacing(recipient: ActiveRecipient): { spacingMs: number };
  readonly maxInFlight: number;
}
export class NotificationOutbox {
  enqueue(message: OutgoingNotification): void;
  registerTransport(transport: NotificationTransport): void;
  history(): readonly DeliveryRecord[];
  stats(): DeliveryStats;
}
```

- **Очередь на получателя**, внутри — по приоритету (`alarm` → `normal` → `bulk`), затем по порядку постановки. В
  полёте — не больше одного сообщения на получателя и `maxInFlight` транспорта всего.
- Получатель читается **в момент отправки** (кэш активных получателей в памяти, сброс по `audit.committed` с типами
  `notificationRecipient.*`): не `active` — сообщение выбрасывается с записью «получатель не активен»; канала без
  зарегистрированного транспорта (почта до шага 170) — запись «канал не настроен».
- **Классы ошибок** (`DeliveryError.kind`) — транспорт переводит ответ своего канала в класс, очередь решает:

  | Класс | Действие очереди |
  |---|---|
  | `rateLimited(retryAfterMs)` | пауза этого получателя, потом тот же |
  | `temporary` | повтор через 2, 4, 8 … 60 с; старше предела (`alarm` — 30 мин, `normal` — 10 мин, `bulk` — 2 ч) — выбросить |
  | `recipientGone(status)` | получатель → `status` (`blocked`/`left`) — транзакция + аудит `notificationRecipient.lost`; очередь получателя очистить |
  | `recipientMoved(update)` | транспорт сам обновил адрес (миграция группы) — повтор сразу |
  | `channelDown` | пауза **всего канала** на 60 с (отказ входа почты, неверный токен), остальные каналы работают |
  | `rejected` | выбросить, код — в журнал отправки |

- **Переполнение:** у получателя > 200 ждущих — выбрасываются самые старые `normal`/`bulk`, в конец — одно «Пропущено
  N сообщений из-за перегрузки»; всего > 5000 — новые `bulk` не принимаются.
- **Журнал отправки** — кольцо из 500 записей: время, получатель (id, имя, канал), источник, итог (`sent` /
  `retrying` / `dropped` / `failed`), код ошибки, заголовок `content.title` (80 символов). Только память.
- **Остановка:** `onModuleDestroy` — до 5 с дослать `alarm`, остальное бросить, в лог — сколько осталось.
- **Время** — интерфейс `OutboxClock { now(); sleep(ms, signal) }`: тесты на виртуальных часах.

## 4. Транспорт Telegram — `modules/notifications/telegram/telegram-transport.ts`

- `send`: `photo` есть и вернул байты — `sendPhoto` с подписью `renderTelegram`; `document` — `sendDocument`; иначе
  `sendMessage`. Кадр не загрузился — текст.
- Темп: личный чат — не чаще раза в 1,1 с; группа — 3,1 с (20 в минуту); `maxInFlight` 4; глобально не больше 25 в
  секунду (общий счётчик транспорта).
- Длина: текст > 4096 символов — несколько сообщений по границам строк; подпись > 1024 — фото/документ с первой
  строкой, остальное следом текстом.
- Ответы Telegram → классы: 429 → `rateLimited`; сеть, таймаут, 5xx → `temporary`; 403 и 400 `chat not found` →
  `recipientGone('blocked' | 'left')`; 400 с `migrate_to_chat_id` → новый `chat_id` в БД + `recipientMoved`; 400
  «can't parse entities» → один повтор без разметки (теги вырезаны) и предупреждение в лог (ошибка кода); 401 →
  `channelDown`; прочие 400 → `rejected`.

## 5. API

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /notifications/log` | `notifications.view` | `{ records: DeliveryRecord[]; stats: DeliveryStats }` (последние 500, новые сверху; статистика по каналам) |
| `POST /notification-recipients/:id/test` | `notifications.manage` | 202 — тестовое «Проверка связи с СКУД «Рефлекс»» (источник `test`) |

`TelegramBotView` (шаг 159) дополни статистикой канала Telegram: отправлено, ошибок, выброшено, в очереди — с запуска.

## 6. Перевод прямых отправок

Ответы на подтверждение и отклонение получателя и ответы опроса на команды (шаг 160) — через очередь
(`priority: 'normal'`, источник `system`).

## Тесты

- `html.spec.ts`: ФИО `<script>&"` экранировано; вложенный `TelegramHtml` не экранируется дважды; `renderTelegram`.
- `notification-outbox.spec.ts` (подставной транспорт + виртуальные часы): «порядок внутри получателя»; «тревога
  обгоняет обычные»; «темп по spacingMs, разные получатели параллельно»; «rateLimited — пауза и повтор»; «temporary —
  отсрочки и выброс по пределу приоритета»; «recipientGone — статус, аудит, очередь очищена»; «channelDown — пауза
  канала, другой канал идёт»; «переполнение — одно сообщение о пропуске»; «получатель не active — выброшено»; «канал
  без транспорта — запись»; «журнал хранит 500»; «остановка досылает тревоги ≤ 5 с».
- `telegram-transport.spec.ts` (фейковый Telegram): «темп личного чата и группы»; «429 → rateLimited»; «403 →
  blocked»; «migrate_to_chat_id → новый chat_id в БД и доставка»; «не разобран HTML → повтор без разметки»;
  «длинный текст делится»; «длинная подпись — фото и текст следом»; «кадр не загрузился — текст».

## Ограничения

- Никакой записи в БД на сообщение (кроме смены статуса получателя и миграции чата).
- Токен и тексты — не в лог (шаг 159).

## После

- `docs/modules/notifications.md` — очередь, классы ошибок, транспорт Telegram, что теряется при перезапуске.
- `[x]` в PROGRESS, заметка, коммит.
