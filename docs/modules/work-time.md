# Рабочее время: work-time

`packages/server/src/modules/work-time/` · Решения — [ADR-0031](../adr/0031-work-time-accounting.md), план —
[stage4, «Рабочее время»](../plan/stage4-reports.md#рабочее-время). Образец устройства — справочник расписаний
доступа ([directories](directories.md#schedules--расписания)), но таблицы и код `schedules` здесь не используются:
расписание доступа («пускать 7:00–22:00») — не рабочее время («работает 9:00–18:00»).

Устроен как справочник: `controller` → `service` (транзакция через `withDomainEvents` + `AuditWriter`) →
`repository(db: PrismaLike, …)`. Устройства не затрагивает: в `SYNC_RULES` события `workSchedule.*` — `none`.

```
work-time.module.ts
work-schedules.controller.ts / .service.ts / .repository.ts
```

## Графики работы (шаг 148)

Три вида (`WORK_SCHEDULE_KINDS`):

| Вид | Дни | Начало смены |
|---|---|---|
| `weekly` | 7 строк, `day_index` 1 = Пн … 7 = Вс | задано у рабочего дня |
| `cycle` | `cycle_length` строк (2..28), день №1 — `cycle_anchor` | задано у рабочего дня |
| `flexible` | 7 строк по дням недели | нет: только норма минут (`duration_minutes`), опоздания не считаются |

- Смена — начало (минута суток 0..1439) + длительность (1..1440) + перерыв (меньше длительности). Конец может быть
  на следующий день; смена относится к дню **начала** (ADR-0031, п. 2).
- Выходной — без начала и длительности, перерыв 0.
- Допуски опоздания и раннего ухода — 0..120 минут; способ подсчёта `calculation` — `firstLast` (по умолчанию) или
  `intervals`; `respect_holidays` — праздники у сменного цикла (у `weekly`/`flexible` действуют всегда, шаг 149).
- Сохранение — целиком: `PUT` обновляет строку графика (блокирует её от параллельного `PUT`), затем
  `deleteMany` + один `createMany` дней. Без изменений — без записи и события.
- У не-цикла длина и опорная дата цикла обнуляются схемой, а не отвергаются: форма может прислать их при смене вида.
- Удаление пока свободное; запрет удалить назначенный график (FK `Restrict`) — шаг 150.

### «Смена на дату» — `shared/src/work-time/schedule.ts`

`planDay(schedule, date) → PlannedDay` — `shift` (начало, длительность, перерыв), `norm` (свободный график:
норма и перерыв) или `dayOff`. Одна функция для сервера (табель, шаг 153) и клиента (предпросмотр календаря, шаг
151). День недели и разница дат считаются в UTC от строки `ГГГГ-ММ-ДД` (`isoWeekday`, `daysInclusive` из
`time/zoned.ts`) — пояс машины не сдвигает день. День цикла — математический остаток: даты до опорной тоже
работают. Праздники — параметром в шаге 149.

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/work-schedules` | `workTime.view` | — | `WorkScheduleItem[]` (с днями, по имени) |
| `GET /api/work-schedules/:id` | `workTime.view` | — | `WorkScheduleItem` |
| `POST /api/work-schedules` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` |
| `PUT /api/work-schedules/:id` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` (дни заменяются целиком) |
| `DELETE /api/work-schedules/:id` | `workTime.manage` | — | 204 |

- Ошибки: имя занято — `workSchedule.nameTaken` (409, `fieldErrors.name`); нарушения схемы — 400 с путями
  `days.<i>.startMinute`, `days.<i>.breakMinutes`, `cycleAnchor`, `days` (число дней).
- Журнал: `workSchedule.created/updated/deleted` (группа «Рабочее время», `workTime.view`), `entityType =
  'workSchedule'`, `entityId` — id графика. SSE на клиенте → `queryKeys.workSchedules.all`.

## Таблицы

`work_schedules`, `work_schedule_days` — [DATA_MODEL](../DATA_MODEL.md). CHECK руками в миграции
`20261014104721_work_schedules`.

## Файлы

| Файл | Что |
|---|---|
| `shared/src/work-time/schedule.ts` | Виды, способы подсчёта, `WorkScheduleDefinition`, `planDay` |
| `shared/src/schemas/work-schedule.ts` | `saveWorkScheduleSchema` (правила по виду графика — `superRefine`), `WorkScheduleItem` |
| `server/src/modules/work-time/` | Модуль, справочник графиков |
