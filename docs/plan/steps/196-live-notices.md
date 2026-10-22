# Шаг 196. [UI] Уведомления по вкладке

**Этап:** вне плана · **Зависит от:** [195] · **Тип:** UI · [ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), пп. 1–2

## Цель

Оператор на вкладке видит, что другой оператор сейчас создал, изменил или удалил то, что на ней показано. Паттерн
один для всех вкладок; на остальных вкладках — тишина.

Прочитай: [DESIGN.md](../../ui/DESIGN.md); ADR-0036, п. 1 (правило показа); `lib/notify.tsx`;
`components/layout/nav-items.ts`.

## 1. Контракт разделов — `shared/src/events/live-sections.ts`

```ts
export const LIVE_SECTIONS = {
  personas: ['personas'], departments: ['departments'], positions: ['positions'], accessGroups: ['accessGroups'],
  schedules: ['schedules'], territories: ['territories'], devices: ['devices'], users: ['users'],
  reports: ['reports'], workTime: ['workTime'], notifications: ['notifications'], system: ['system'],
  journal: [], photoControl: [], presence: [], remote: [],
} as const satisfies Record<string, readonly EventGroup[]>;
export type LiveSection = keyof typeof LIVE_SECTIONS;
export const DOOR_ALARM_SECTIONS: readonly LiveSection[] = ['journal', 'devices', 'photoControl'];
export const PHOTO_REJECTION_SECTIONS: readonly LiveSection[] = ['personas'];
/** Типы без уведомления: чтение, а не изменение. */
const LIVE_NOTICE_EXCLUDED: ReadonlySet<EventType> = new Set(['report.exported']);
export function liveSectionsOf(type: EventType): readonly LiveSection[];  // по Map, построенной при загрузке модуля
```

Транзитные типы и группа `auth` — ни в одном разделе (журнал, «Кто на объекте» и т. п. живые сами).
`journal: []` — журнал и так показывает строки сразу.

## 2. Решение — `client/src/lib/live/live-notice.ts`, чистая функция

```ts
export function liveNoticeFor(type, data: SseFrameData | null, section: LiveSection | null, meId: string | null): LiveNoticeItem | null
// LiveNoticeItem = { type, title, summary, actor: SseFrameActor, ids }
```

Порядок — ADR-0036, п. 1: `section` нет → `null`; `data` нет / `replayed` / нет `actor` / `actor.id === meId` → `null`;
раздел не в `liveSectionsOf(type)` → `null`; иначе элемент с `title = EVENT_CATALOG[type].title`.

## 3. Раздел текущей вкладки

`NavItem.section?: LiveSection` — проставить всем пунктам меню. `lib/live/current-section.ts`:
`sectionForPath(pathname)` — пункт с самым длинным совпавшим префиксом (`/personas/abc` → `personas`; `/` → `null`).
Хук `useLiveSection()` — `useRouterState({ select: (s) => sectionForPath(s.location.pathname) })`.

## 4. `components/layout/LiveNotices.tsx` — в корневом макете вместо глобальных нотификаторов

- `useSseFrames` → `liveNoticeFor` → в буфер раздела. Буфер отдаётся через `LIVE_NOTICE_WINDOW_MS = 1000` после
  первого элемента (массовые операции — одно уведомление).
- Один элемент: заголовок — `title` события, текст — `summary`, ниже — `UI_MESSAGES.liveNotices.byActor(name)`;
  ссылка — на сотрудника (`ids.personaId`, тип не `*.deleted`/`bulkDeleted`) или устройство (`ids.deviceId`, не
  `device.deleted`), и только если оператор сейчас не на этой же карточке.
- Несколько: заголовок `UI_MESSAGES.liveNotices.manyTitle(n)` («12 изменений» — склонение функцией словаря),
  текст — `UI_MESSAGES.liveNotices.manyBy(names)` (до трёх имён и «и ещё N»).
- Одно уведомление на раздел: `id = live-${section}` (`notify.live` = update+show, как `attention`), `autoClose`
  6000, цвет — `brand` (не красный: это не ошибка).
- Ушёл с вкладки — уведомление её раздела закрывается и буфер сбрасывается.
- `notify.live({ id, title, message, link })` — в `lib/notify.tsx`.

## 5. Тексты

`UI_MESSAGES.liveNotices`: `byActor(name)` («Оператор: {name}»), `manyTitle(count)`, `manyBy(names, rest)`.

## Тесты

- `shared/src/events/live-sections.spec.ts`: каждый нетранзитный тип не из `auth` и не из исключений попадает хотя бы
  в один раздел; транзитные и `auth.*` — ни в один; `persona.updated` → `['personas']`.
- `client/src/lib/live/live-notice.spec.ts`: каждое условие правила — отдельный тест (своё событие, досылка, без
  оператора, чужой раздел, нет раздела, показ).
- `client/src/lib/live/current-section.spec.ts`: префиксы.

## Проверка

`bun run dev`; два браузерных контекста под разными операторами (разовый скрипт по образцу `scripts/ui-check.ts`,
не коммитить): первый на «Сотрудниках», второй меняет сотрудника через API → у первого уведомление, у второго нет;
первый на «Должностях» — уведомления нет. Светлая, тёмная тема, 390 px.
