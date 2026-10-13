# Шаг 149. Праздники и отсутствия

**Этап:** 4, фаза R · **Зависит от:** [148] · **Тип:** серверный + shared

## Цель

Табель должен знать, что 1 мая — праздник, суббота 1 ноября — рабочий перенос, а у Иванова отпуск — иначе всё это
станет «прогулом». Два справочника: производственный календарь объекта и отсутствия сотрудников.

Прочитай: [ADR-0031](../../adr/0031-work-time-accounting.md), п. 3, 5.

## 1. Праздники

### Таблица и shared

- `holidays` — по модели данных этапа; CHECK `kind IN ('holiday','workday','short')`, `(kind = 'workday') =
  (replaces_weekday IS NOT NULL)`, `replaces_weekday BETWEEN 1 AND 7`.
- `shared/src/work-time/holidays.ts`: тип `HolidayInfo { date, kind, replacesWeekday }`, константа
  `FIXED_RU_HOLIDAYS` (месяц-день: 01-01…01-08, 02-23, 03-08, 05-01, 05-09, 06-12, 11-04). Названия праздников — в
  новом словаре `shared/src/messages/work-time.ts` (`WORK_TIME_MESSAGES`): сервер вставляет их в БД.
- **`planDay(schedule, date, holiday: HolidayInfo | null)`** — третий параметр (обнови вызовы и тесты шага 148):
  - `weekly`, `flexible`: `holiday` → `{ kind: 'holiday' }` (новый вид `PlannedDay`); `workday` → план дня недели
    `replacesWeekday`; `short` → смена/норма короче на 60 мин (не короче 60 мин), признак `shortened: true`;
  - `cycle`: при `respectHolidays = false` праздники не действуют; при `true` — `holiday` → `holiday`, `short` →
    короче; `workday` у цикла не действует (переносы — для пятидневки).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /holidays?year=2027` | `workTime.view` | год 2000–2100 | `HolidayItem[]` по дате |
| `PUT /holidays/:date` | `workTime.manage` | `saveHolidaySchema` (`kind`, `name` 1–100, `replacesWeekday?`) | `HolidayItem` (вставка или замена) |
| `DELETE /holidays/:date` | `workTime.manage` | — | 204 |
| `POST /holidays/fixed` | `workTime.manage` | `{ year }` | `{ added: number }` — фиксированные праздники года, которых ещё нет; существующие даты не трогаются |

Аудит: `holiday.saved`, `holiday.deleted`, `holiday.fixedAdded` (с годом и числом). SSE — `holiday.*` → ключ года.

## 2. Отсутствия

### Таблица и shared

- `absences` — по модели данных этапа; CHECK `kind IN (…ABSENCE_KINDS…)`, `date_from <= date_to`, `note` ≤ 500.
- `shared/src/work-time/absences.ts`: `ABSENCE_KINDS = ['vacation','sick','businessTrip','dayOff','other']`.
  Названия и буквенные обозначения для табеля — в `WORK_TIME_MESSAGES` (как в форме Т-13: «ОТ», «Б», «К»; для
  отгула и прочего — «ОГ», «ДР»; заказчик может поменять в словаре).
- `saveAbsenceSchema`: `personaId`, `kind`, `dateFrom`, `dateTo` (`ГГГГ-ММ-ДД`), `note?`; длительность ≤ 366 дней.

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /absences?from=&to=&personas=&departments=&includeNested=` | `workTime.view` | период ≤ 366 дней | `AbsenceItem[]` (с ФИО и подразделением) |
| `POST /absences` | `workTime.manage` | `saveAbsenceSchema` | `AbsenceItem` |
| `PUT /absences/:id` | `workTime.manage` | `saveAbsenceSchema` (сотрудника сменить нельзя — 400) | `AbsenceItem` |
| `DELETE /absences/:id` | `workTime.manage` | — | 204 |

- **Пересечение запрещено, без гонок:** в транзакции сервиса сначала `PersonasRepository.lockActive(tx, personaId)` —
  новый метод: `SELECT id FROM personas WHERE id = $1 AND deleted_at IS NULL FOR UPDATE` (удалён или нет —
  `persona.notFound`), затем поиск пересекающихся (`date_from <= :to AND date_to >= :from`, кроме себя) →
  `absence.overlaps` с датами и `absenceId` в `params`. Два оператора одновременно — второй ждёт блокировку и видит
  первое отсутствие.
- Аудит `absence.created/updated/deleted` с `target.persona` — запись видна в журнале по сотруднику. ФИО в шаблоне —
  именительный падеж: «{fio}: отпуск 01.11–14.11».
- Мягко удалённый сотрудник: его отсутствия остаются (история), но новые не создаются.
- SSE — `absence.*` → ключи списка и сотрудника.

## Тесты

- `holidays.spec.ts` (shared): каждый вид праздника на пятидневке; перенос «суббота работает как понедельник»;
  сокращённый день; цикл с `respectHolidays` и без.
- `holidays.e2e.spec.ts`: «права»; «PUT вставляет и заменяет»; «fixed добавляет только недостающие и возвращает число»;
  «workday без replacesWeekday — 400».
- `absences.e2e.spec.ts`: «пересечение — 409 absence.overlaps»; «стык (одно кончается 10-го, другое с 11-го) —
  можно»; «изменение не пересекается само с собой»; «параллельные POST на пересекающиеся даты — один успех, один 409»
  (два запроса через `Promise.all`); «удалённому сотруднику — 404»; «запись в журнале по сотруднику».

## Ограничения

- Производственный календарь не загружается из интернета и не зашивается целиком — только фиксированные даты
  (ADR-0031, п. 3).
- UI — шаги 151 (календарь) и 152 (отсутствия).

## После

- `docs/modules/work-time.md` — праздники, отсутствия, правило пересечений; `docs/DATA_MODEL.md`.
- `[x]` в PROGRESS, заметка, коммит.
