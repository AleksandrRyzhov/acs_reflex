# Общий пакет — packages/shared

`@reflex/shared`: точка входа `src/index.ts` (всё реэкспортируется). Импортируется сервером и клиентом как
исходники TS, без сборки. Зависимость одна — `zod`.

| Путь | Что | Кто использует |
|---|---|---|
| `errors/codes.ts` | `ERROR_CATALOG`: код → HTTP-статус + шаблон сообщения (~100 кодов) | `AppException`, `AllExceptionsFilter`, клиент (`formatErrorMessage`) |
| `errors/app-exception.ts`, `response.ts` | `AppException(code, params, fieldErrors?)`, формат ответа `{code, message, params, fieldErrors}` | сервер |
| `permissions/catalog.ts` | Реестр прав: `group`, `title`, `implies`; `expandPermissions` | guard'ы, UI прав операторов, `PermissionGate` |
| `events/catalog.ts` | `EVENT_CATALOG`: тип аудита → `requiredPermission`, шаблон `summary`, severity, `transient` (~74 типа) | `AuditWriter`, SSE-фильтр, журнал, клиент |
| `events/kinds.ts` | `EVENT_KINDS`: свои виды событий устройств ([ADR-0049](../adr/0049-own-event-kinds.md)) — ключ `<группа>.<имя>` (не переименовывается), категория (`EVENT_KIND_CATEGORIES`), важность, хранить ли, название, «по карте»; неизвестные `alarm.unknown`/`device.unknown` с шаблоном `{code}` (`eventKindTitle`); наборы `DOOR_ALARM_KINDS`, `DOOR_OPENED_KIND`, `EXIT_BUTTON_PRESSED_KIND`, `DOOR_UNLOCK_CAUSE_KINDS`, `PASSAGE_EVENT_KINDS`, `EVENTS_LOST_KINDS`. Коды производителя переводит драйвер | приём событий (шаг 250), журнал, отчёты, рассылки (шаг 251) |
| `events/access-catalog.ts` | До шага 251: `ACCESS_EVENT_CATALOG` — коды ISAPI `major:minor` → категория, название; категории и типы — псевдонимы из `kinds.ts`, совпадение с переводом драйвера проверяет тест | приём событий, журнал, отчёты, рассылки |
| `events/severity.ts`, `sse-timing.ts` | Важность событий; интервалы heartbeat/watchdog SSE | сервер и клиент |
| `schemas/*.ts` | Zod-схемы DTO + выведенные типы (`*Dto`, `*Item`, `*Detail`) — по файлу на ресурс | `ZodValidationPipe`, формы клиента |
| `schemas/setup.ts` | `setupZodLocale()` — русские сообщения Zod по умолчанию (вызывается в `main.ts`) | сервер, клиент |
| `messages/ui/` | `UI_MESSAGES` — все тексты интерфейса, секция на экран; файлы по экранам (`common`, `home`, `auth`, `journal`, `reports`, `system`, `devices`, `directories`, `work-time`, `personas`, `notifications`, `intercom`), `index.ts` собирает объект; `format.ts` — экспортируемые функции подстановки и склонения; `internal.ts` — закрытые общие помощники (не экспортируются) | клиент |
| `messages/reports.ts` | `REPORT_MESSAGES` — названия отчётов, колонки, показатели, примечания, строки подзаголовка; склонение «проход» | сервер (`modules/reports`), клиент |
| `reports/*.ts` | Отчёты (ADR-0029): `REPORT_CATALOG` (поле `archivable` — галочка «+ архивные события», ADR-0047; `archive=1` у остальных — 400), модель `ReportResult`, общая форма `reportQuerySchema`, `resolveReportPeriod`, табло присутствия `presenceQuerySchema`/`PresenceSnapshot` | сервер и клиент |
| `time/zoned.ts` | Календарь в часовом поясе через `Intl`: `zonedDayStart`, `zonedDateString`, `formatZonedDateTime`, арифметика дат | отчёты |
| `schemas/common.ts` | `entityIdSchema`, `dateOnlySchema`, `listParam` (список через запятую), `booleanParam` (`1`/`0`), `territoryIdParam` | журнал, отчёты |
| `personas/name.ts` | `normalizePersonaName`, `personaFullName` — ФИО для поиска и показа | репозиторий, журнал |
| `personas/plate.ts` | `normalizePlateNumber` (кириллица → латиница, верхний регистр) | автономера |
| `personas/validity.ts` | `localDateString`, статус срока доступа | сервер и клиент |
| `personas/filter.ts`, `search-date.ts` | Модель фильтра списка / массовых операций, разбор дат в поиске | `PersonaFilterService`, клиент |
| `departments/tree.ts` | Построение дерева подразделений | сервер и клиент |
| `schedules/intervals.ts` | Проверка пересечений и лимита интервалов | сервер и клиент |
| `work-time/schedule.ts` | Графики работы (ADR-0031): виды, `WorkScheduleDefinition`, `planDay(schedule, date, holiday)` — смена графика на дату с учётом календаря | сервер (табель) и клиент (календарь) |
| `work-time/assignments.ts` | `scheduleOnDate` — какой график у сотрудника на дату (своя строка → подразделение вверх по дереву → нет); границы дат назначений | сервер (назначения, табель) и клиент |
| `work-time/holidays.ts`, `absences.ts` | Виды дня календаря, `HolidayInfo`, `FIXED_RU_HOLIDAYS`; виды отсутствий | сервер и клиент |
| `messages/work-time.ts` | `WORK_TIME_MESSAGES`: названия праздников (сервер вставляет в БД), виды отсутствий и буквы табеля | сервер и клиент |
| `text/template.ts` | Подстановка `{param}` в шаблоны | ошибки, события |

## Правила

- Новый код ошибки — только в `errors/codes.ts`; `params` всегда с идентификаторами (клиент строит ссылки).
- `{fio}` в шаблонах — только в именительном падеже: склонения нет (нужна была бы библиотека).
- Схема валидации пишется один раз здесь; на сервере не дублируется.
- Сообщения для разработчика (английские) в словари не идут.
- Каталог событий пополняется без миграции: `events.type` — строка без CHECK.
