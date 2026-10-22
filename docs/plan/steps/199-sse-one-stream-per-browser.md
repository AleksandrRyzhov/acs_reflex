# Шаг 199. Один поток SSE на браузер

**Этап:** вне плана · **Зависит от:** [195] · **Тип:** клиент + сервер · [ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), п. 7

## Цель

Вкладки одного браузера делят одно соединение `GET /api/sse`. Десять вкладок — одно соединение, одна проверка прав
на сервере и один догон после перезапуска.

## 1. Сервер — `?lastEventId=`

`SseController`: если заголовка `Last-Event-ID` нет, берётся query-параметр `lastEventId` (та же проверка
`parseLastEventId`). Заголовок важнее (его ставит сам браузер при авто-переподключении). Комментарий: `EventSource`
не позволяет задать заголовок при создании — новая ведущая вкладка передаёт id так.

## 2. Клиент — `lib/sse/shared-stream.ts`

```ts
export interface StreamSink { frame(type: string, raw: string): void; status(s: SseStatus): void; resync(): void }
export function connectSharedStream(sink: StreamSink, options: { channelName: string; lockName: string; open: (lastEventId: string | null) => EventSource }): () => void
```

- Есть `navigator.locks` и `BroadcastChannel` → `navigator.locks.request(lockName, …)`: получившая замок вкладка —
  ведущая: открывает `EventSource` (вся логика переподключения и watchdog из `SseProvider` — у неё), каждый кадр
  применяет у себя и шлёт в канал `{ kind: 'frame', type, raw, id }`, статус — `{ kind: 'status' }`, resync —
  `{ kind: 'resync' }`. Последний `lastEventId` хранится в памяти ведущей и рассылается с кадром.
- Ведомые слушают канал, помнят последний id. Ведущая закрылась (замок освобождён) → следующая берёт замок и
  открывает поток с `?lastEventId=<последний id>`.
- Нет API → поведение как раньше (`open(null)` в этой вкладке).
- Новая вкладка при открытии шлёт `{ kind: 'hello' }`, ведущая отвечает текущим статусом.
- Имя канала/замка — с id пользователя (`rx-sse:<userId>`): после смены пользователя в браузере (выход → вход другим)
  кадры прошлого не смешиваются.
- Выход: эффект `SseProvider` снимается → ведущая закрывает `EventSource` и отпускает замок; ведомые сами закрываются
  тем же эффектом.

## Тесты

- Сервер, e2e: подключение с `?lastEventId=<id>` без заголовка получает догон; мусор в параметре → `sse.resyncRequired`.
- Клиент, `shared-stream.spec.ts`: два «окна» с фейковыми `locks`/`BroadcastChannel` (минимальные классы в тесте):
  кадр ведущей доходит до ведомой; освобождение замка ведущей → ведомая открывает поток с последним id; без API —
  каждая открывает своё.

## Проверка

Две вкладки `bun run dev`: в DevTools → Network один запрос `sse`; закрыть первую — во второй появляется свой, с
`lastEventId`; правка в одной вкладке обновляет обе.
