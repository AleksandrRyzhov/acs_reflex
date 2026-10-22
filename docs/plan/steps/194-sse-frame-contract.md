# Шаг 194. Контракт кадра SSE в shared: кто сделал и что

**Этап:** вне плана · **Зависит от:** [193] · **Тип:** shared + сервер + клиент (разбор) ·
[ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), п. 2

## Цель

Кадр несёт всё, что нужно уведомлению, без запроса за текстом: id сущностей, оператора и строку журнала. Формат —
один для записей аудита и транзитных кадров, описан в `shared`.

## 1. `shared/src/events/sse-frame.ts` (экспорт из `events/index.ts`)

```ts
export const SSE_FRAME_ID_FIELDS = ['userId', 'personaId', 'deviceId', 'departmentId', 'accessGroupId', 'scheduleId', 'entityId'] as const;
export type SseFrameIdField = (typeof SSE_FRAME_ID_FIELDS)[number];
export type SseFrameIds = Partial<Record<SseFrameIdField, string>>;
export interface SseFrameActor { readonly id: string; readonly name: string }
export interface SseFrameData {
  readonly ids: SseFrameIds;
  readonly actor?: SseFrameActor;   // только запись аудита с оператором
  readonly summary?: string;        // строка журнала, ≤ SSE_SUMMARY_MAX_LENGTH
  readonly replayed?: true;         // досылка по Last-Event-ID
}
export const SSE_SUMMARY_MAX_LENGTH = 300;
export function parseSseFrameData(raw: string): SseFrameData | null;  // JSON → проверка формы вручную, без zod (горячий путь)
export function truncateSummary(summary: string): string;             // обрезка с «…»
```

`parseSseFrameData`: не объект или `ids` не объект → `null`; лишние поля игнорируются; поля не той формы
(`actor` без строковых `id`/`name`, `summary` не строка) — отбрасываются, остальное остаётся.

## 2. Сервер

- `OutboxMessage` — `{ id, type, data: SseFrameData }` вместо `entityIds`.
- `OutboxDispatcher`: `ENTITY_ID_FIELDS` → `SSE_FRAME_ID_FIELDS` из shared; `select` + `actorUserId`,
  `actorNameSnapshot`, `actorLoginSnapshot`, `summary`. `toFrameData(row)`: `actor` — если `actorUserId`, имя —
  `actorNameSnapshot ?? actorLoginSnapshot ?? ''`; `summary` — `truncateSummary`. `replay()` ставит `replayed: true`.
- `SseHub.broadcastTransient(type, data: SseFrameIds)` пишет `{ ids: data }`.
- Кадры — `JSON.stringify` (перевод строки в `summary` экранируется — кадр не разорвать).

## 3. Клиент

`SseProvider`: `parseFrameData` → `parseSseFrameData`; `invalidation-map.ts`: `SSE_DATA_INVALIDATION` получает
`SseFrameData | null`, `photoControl.passage` читает `data?.ids.deviceId`. Спеки клиента обновить.

## Тесты

- `shared/src/events/sse-frame.spec.ts`: разбор правильного кадра; мусор → `null`; кривой `actor` отброшен, `ids`
  остались; `truncateSummary` режет до 300 с «…» и не трогает короткую.
- `catalog.spec.ts`: «шаблоны summary не подставляют пин-код» — ни один `template` не содержит `{pin` (запрет №6).
- `sse.controller.e2e.spec.ts`: кадр `user.created` от оператора несёт `actor` (id и имя оператора) и `summary`; кадр
  без оператора (`actor: null`) — без `actor`; в кадре нет `ipAddress`/`userAgent`; кадр догона — `replayed: true`;
  событие с `summary`, содержащим `\n`, приходит одним кадром (одна строка `data:`).
- Существующие проверки `JSON.parse(frame.data)` в e2e и `outbox.dispatcher.spec.ts` — на новую форму (`.ids`).

## Документация

`docs/modules/journal-sse.md`: «Кадр содержит тип и id сущностей, но не данные» → описание `SseFrameData` и ссылка на
ADR-0036. `docs/DATA_FLOW.md` — если там описан кадр, так же.
