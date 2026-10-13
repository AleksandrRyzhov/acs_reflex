# Шаг 148. Графики работы: модель, справочник, «смена на дату»

**Этап:** 4, фаза R · **Зависит от:** [141] · **Тип:** серверный + shared

## Цель

Справочник «Графики работы» — когда сотрудник **должен** работать: пятидневка, сменный цикл («2/2», «сутки через
трое»), свободный график с нормой часов. И чистая функция «какая смена у графика в эту дату» — одна для сервера
(табель) и клиента (предпросмотр календаря в шаге 151).

Прочитай: [ADR-0031](../../adr/0031-work-time-accounting.md), п. 1–2; [stage4, «Модель данных»](../stage4-reports.md#рабочее-время);
образец справочника с вложенными строками — расписания доступа (`modules/schedules/`, шаги 51–52).

## 1. Shared: `packages/shared/src/work-time/`

### `schedule.ts`

```ts
export const WORK_SCHEDULE_KINDS = ['weekly', 'cycle', 'flexible'] as const;
export const WORK_CALCULATIONS = ['firstLast', 'intervals'] as const;

export interface WorkDayDefinition {
  readonly dayIndex: number;            // weekly/flexible: 1 = Пн … 7 = Вс; cycle: 1..cycleLength
  readonly isWorking: boolean;
  readonly startMinute: number | null;  // 0..1439; у flexible всегда null
  readonly durationMinutes: number | null; // 1..1440 (у flexible — норма)
  readonly breakMinutes: number;        // 0..duration
}
export interface WorkScheduleDefinition {
  readonly kind: WorkScheduleKind;
  readonly cycleLength: number | null;  // 2..28 у cycle
  readonly cycleAnchor: string | null;  // ГГГГ-ММ-ДД — день №1 цикла
  readonly lateToleranceMinutes: number;
  readonly earlyToleranceMinutes: number;
  readonly calculation: WorkCalculation;
  readonly respectHolidays: boolean;
  readonly days: readonly WorkDayDefinition[];
}

export type PlannedDay =
  | { readonly kind: 'shift'; readonly date: string; readonly startMinute: number; readonly durationMinutes: number; readonly breakMinutes: number }
  | { readonly kind: 'norm'; readonly date: string; readonly normMinutes: number; readonly breakMinutes: number } // flexible
  | { readonly kind: 'dayOff'; readonly date: string };

/** What the schedule plans for a local date. Holidays — step 149 adds a parameter. */
export function planDay(schedule: WorkScheduleDefinition, date: string): PlannedDay;
```

- День недели и разница дат — из строки `ГГГГ-ММ-ДД` через `Date.UTC` (не локальный `Date`: иначе часовой пояс
  машины сдвинет день).
- Цикл: `index = mod(daysBetween(anchor, date), cycleLength) + 1`, где `mod` — математический (даты до опорной тоже
  работают).
- Смена может кончаться на следующий день (`startMinute + durationMinutes > 1440`) — это всё ещё смена **этой** даты.

### `schemas/work-schedule.ts`

`saveWorkScheduleSchema` — поля графика + `days`; `superRefine` (ошибки — в `fieldErrors` по путям `days.3.startMinute`):

- `weekly` и `flexible` — ровно 7 дней с индексами 1..7; `cycle` — ровно `cycleLength` дней 1..N, `cycleAnchor` задан;
- рабочий день `weekly`/`cycle` — начало и длительность заданы; `flexible` — длительность (норма) задана, начала нет;
- выходной — начало и длительность `null`, перерыв 0;
- перерыв меньше длительности; допуски 0..120; имя 1–100.

## 2. Таблицы

`work_schedules`, `work_schedule_days` — по модели данных этапа; CHECK из таблицы там же — руками в `migration.sql`.

## 3. Сервер — `modules/work-time/`

```
work-time.module.ts
work-schedules.controller.ts / .service.ts / .repository.ts
```

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /work-schedules` | `workTime.view` | — | `WorkScheduleItem[]` (с днями) |
| `GET /work-schedules/:id` | `workTime.view` | — | `WorkScheduleItem` |
| `POST /work-schedules` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` |
| `PUT /work-schedules/:id` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` (дни заменяются целиком в той же транзакции) |
| `DELETE /work-schedules/:id` | `workTime.manage` | — | 204 |

- Права: группа `workTime: 'Рабочее время'`, `workTime.view` «Просмотр графиков работы», `workTime.manage`
  «Управление графиками работы» (`implies: ['workTime.view']`).
- Аудит `workSchedule.created/updated/deleted` (шаблоны с именем), SSE — `workSchedule.*` → ключ справочника.
- Имя занято — `workSchedule.nameTaken` (`P2002` вокруг транзакции).
- Удаление графика, на который ссылаются назначения, появится в шаге 150 (FK `Restrict`) — здесь удаление простое.
- Строки дней пишутся `createMany` одной командой (не по одной).

## Тесты

- `schedule.spec.ts` (shared): пятидневка — понедельник рабочий, воскресенье выходной; цикл 2/2 от опорной даты и
  **до** неё; «сутки через трое» (цикл 4, день 1 — смена 08:00 на 1440 мин); ночная смена 20:00 + 720 — смена даты
  начала; свободный график — норма; разные часовые пояса машины не меняют результат (запуск с `TZ=Asia/Vladivostok`
  в отдельном тесте через подмену — или проверка, что функция не вызывает `getDay()`/`getDate()`).
- `work-schedule.schema.spec.ts`: каждое правило `superRefine` — отдельный тест с путём ошибки.
- `work-schedules.e2e.spec.ts`: «без права — 403 на изменение, 200 на чтение с workTime.view»; «создание и чтение с
  днями»; «PUT заменяет дни целиком»; «имя занято — 409»; «аудит записан».

## Ограничения

- Не путать с расписаниями доступа: ни таблиц, ни кода `schedules` не трогать.
- Назначения, праздники, отсутствия — шаги 149–150; UI — 151–152.

## После

- `docs/modules/work-time.md` — новый файл модуля (по образцу `directories.md`); `docs/ARCHITECTURE.md` — строка
  модуля; `docs/DATA_MODEL.md` — группа «Рабочее время»; `docs/modules/auth-permissions.md` — права.
- `[x]` в PROGRESS, заметка, коммит.
