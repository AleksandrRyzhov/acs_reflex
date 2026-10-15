# Справочники: positions, departments, schedules, access-groups

`packages/server/src/modules/{positions,departments,schedules,access-groups}/` · Эталон модуля и экрана —
[PATTERNS](../PATTERNS.md#экран-справочника) (`positions`).

Все четыре устроены одинаково: `controller` → `service` (транзакция через `withDomainEvents` + `AuditWriter`) →
`repository(db: PrismaLike, …)`. Журнал: `<entity>.created/updated/deleted`. Схемы — `shared/src/schemas/*.ts`.

## positions — должности

Плоский список, имя уникально. Удаление свободное: у сотрудников `position_id` обнуляется (`SetNull`).

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/positions` · `GET /:id` | `positions.view` | — | `PositionItem[]` / `PositionItem` |
| `POST` · `PUT /:id` | `positions.manage` | `savePositionSchema` | `PositionItem` |
| `DELETE /:id` | `positions.manage` | — | 204 |

## departments — подразделения (дерево)

- `parent_id` + рекурсивный CTE; `path`/`depth` денормализованы **только для сортировки**; `sort_order` — порядок
  среди соседей.
- Перемещение (`/move`) — один UPDATE поддерева; защита от циклов — в сервисе; CHECK `parent_id <> id`.
- Имя уникально среди соседей (два частичных unique-индекса).
- Удаление с сотрудниками (включая мягко удалённых) или с детьми — отказ (`Restrict`).
- `shared/src/departments/tree.ts` — построение дерева, общее для клиента и сервера.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/departments` · `GET /:id` | `departments.view` | — | `DepartmentItem[]` / `DepartmentItem` |
| `POST` | `departments.manage` | `createDepartmentSchema` | `DepartmentItem` |
| `PUT /:id` | `departments.manage` | `renameDepartmentSchema` | `DepartmentItem` |
| `POST /:id/move` | `departments.manage` | `moveDepartmentSchema` | `DepartmentItem` |
| `DELETE /:id` | `departments.manage` | — | 204 |
| `GET /:id/work-schedules` | `workTime.view` | — | `WorkScheduleAssignments` — графики работы с даты и что действует сегодня (контроллер в `work-time`, шаг 150) |
| `PUT /:id/work-schedules` | `workTime.manage` | `saveDepartmentWorkScheduleSchema` | `WorkScheduleAssignments` |
| `DELETE /:id/work-schedules/:validFrom` | `workTime.manage` | — | `WorkScheduleAssignments`; только ещё не вступившее |

Назначения графиков уходят каскадом при удалении подразделения; действуют на всех внутри и во вложенных — правило
даты в [work-time](work-time.md#назначение-графиков-с-даты-шаг-150).

## schedules — расписания

- `schedule_intervals(weekday 1–7, start_minute, end_minute, slot 1..8)`: минуты от полуночи, ≤ 8 интервалов в день
  (лимит Hikvision `weekPlan 7×8`).
- Пересечения проверяет `shared/src/schedules/intervals.ts` (и на клиенте, и на сервере).
- Расписание, использованное в группе или в «когда активно» правила рассылки (шаг 163), удалить нельзя (`Restrict`):
  отказ перечисляет группы и правила — `schedule.inUse` (только группы, `{accessGroups}`, `accessGroupId`),
  `schedule.inUseByRules` (только правила, `{notificationRules}`, `notificationRuleId`), `schedule.inUseByGroupsAndRules`
  (оба списка). Предварительная проверка + перехват `P2003` с перечитыванием.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/schedules` | `schedules.view` | — | `ScheduleListItem[]` |
| `GET /:id` | `schedules.view` | — | `ScheduleDetail` |
| `POST` · `PUT /:id` | `schedules.manage` | `saveScheduleSchema` | `ScheduleDetail` |
| `DELETE /:id` | `schedules.manage` | — | 204 |

## access-groups — группы доступа

- Группа — набор строк «зона + расписание + все двери / выбранные двери» (шаг 137, [ADR-0026](../adr/0026-access-by-zones.md)):
  `access_group_zones` (PK `(access_group_id, territory_id)` — одна строка на зону) и `access_group_zone_doors`
  (выбранные двери строки). «Все двери» пускают и через дверь, поставленную в зону позже; дверь без зоны не пускает
  никого. Кто куда допущен читается только через `effectiveGrantsSql` (`modules/access-groups/effective-grants.sql.ts`).
- Сохранение (полная замена строк) — под `ADVISORY_LOCKS.accessLayout` (создание: сначала `accessGroupsCreate`).
  Проверки по полям `zones.<i>.…`: зона нескрыта и расписание есть — `accessGroup.itemReferenceMissing`;
  выбранная дверь **сейчас** стоит в зоне строки — `accessGroup.doorNotInZone` (422); повтор зоны и «выбранные» без
  дверей — 400 от схемы; у «всех дверей» список дверей отбрасывается. Без изменений — без записи и события.
- Список: `zoneCount` (строк) и `doorCount` (двери по `effectiveGrantsSql`, один `GROUP BY` на список). Карточка:
  `zones[].doors` — у «всех дверей» текущие двери зоны, у «выбранных» — выбранные.
- Зону со строкой группы скрыть нельзя (`territory.inGroups`, `{groups}`; и двери, и группы — `territory.inUse`); расписание из строки — удалить нельзя
  (`schedule.inUse`). Счётчик групп у расписания — различные группы (`count(DISTINCT access_group_id)`).
- `slot 1..128` выдаётся при создании (наименьший свободный). **На терминал не идёт**: номер шаблона на терминале
  выделяется на каждом устройстве свой (`device_templates`, [ADR-0018](../adr/0018-terminal-mapping.md)).
- Нельзя удалить группу с сотрудниками. Устройство, входящее в группы, удаляется только с
  `?detachAccessGroups=true` (`DELETE /devices/:id`), иначе — отказ со списком групп.
- Любое изменение группы или расписания → `audit.committed` → полный раунд синхронизации на всех устройствах.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/access-groups` | `accessGroups.view` | — | `AccessGroupListItem[]` |
| `GET /reference` | `accessGroups.view` | — | `AccessGroupReference` (нескрытые зоны с текущими дверями и расписания для формы) |
| `GET /:id` | `accessGroups.view` | — | `AccessGroupDetail` |
| `POST` · `PUT /:id` | `accessGroups.manage` | `saveAccessGroupSchema` | `AccessGroupDetail` |
| `DELETE /:id` | `accessGroups.manage` | — | 204 |
