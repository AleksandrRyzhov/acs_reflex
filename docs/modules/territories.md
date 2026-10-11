# Территории: territories

`packages/server/src/modules/territories/` · Решения — [ADR-0025](../adr/0025-territories-and-door-placement.md),
план — [stage3-territories.md](../plan/stage3-territories.md). Устроен как справочники
([directories](directories.md)): `controller` → `service` (`withDomainEvents` + `AuditWriter`) →
`repository(db: PrismaLike, …)`. Схемы — `shared/src/schemas/territory.ts`.

## Зоны

Плоский список зон объекта («Офис», «Склад»). «Снаружи» — не зона, а её отсутствие (`NULL`). С шага 137 группа
доступа — строки «зона + расписание» ([directories](directories.md#access-groups--группы-доступа),
[ADR-0026](../adr/0026-access-by-zones.md)): дверь пускает группы своей зоны, дверь без зоны — никого. Двери к зонам
привязывает размещение устройства — [devices](devices.md#размещение-двери).

Два отличия от остальных справочников:

1. **Номер — `Int`, а не UUID** (ADR-0025, п. 2): пишется в каждую строку прохода (шаг 134). Параметр пути —
   `territoryIdParamSchema` (целое `1..2147483647`, иначе 400 `common.validation`), не `entityIdSchema`.
2. **Не удаляется физически, а скрывается** (`deleted_at`, ADR-0025, п. 3): строки журнала ссылаются на зону
   навсегда. Скрытая читается по номеру, в общий список не попадает, менять её нельзя (`territory.notFound`) —
   сначала восстановить.

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/territories` | `territories.view` | `listTerritoriesQuerySchema` | `TerritoryItem[]` — нескрытые, по имени |
| `GET /api/territories?deleted=true` | `territories.view` | — | `TerritoryItem[]` — только скрытые |
| `GET /layout` | `territories.view` | — | `TerritoryLayout` (шаг 132): `territories` — нескрытые `TerritoryItem[]` по имени; `doors` — **все** устройства по имени: `{ deviceId, deviceName, placement }`, `placement` — `DevicePlacement` или `null` |
| `GET /:id` | `territories.view` | `territoryIdParamSchema` | `TerritoryItem` (и скрытая) |
| `POST` | `territories.manage` | `saveTerritorySchema` | `TerritoryItem` |
| `PUT /:id` | `territories.manage` | `saveTerritorySchema` | `TerritoryItem`; скрытая — 404 `territory.notFound` |
| `DELETE /:id` | `territories.manage` | — | 204 — **скрыть** |
| `POST /:id/restore` | `territories.manage` | — | `TerritoryItem`; имя занято нескрытой — 409 `territory.nameTaken` |

`GET /layout` — данные экрана «Территории» ([client](client.md#экран-территории-шаг-132)) одним запросом: у оператора
с `territories.view` может не быть `devices.view` (та же проблема, что у справочника групп доступа, шаг 54). Два
запроса к БД — зоны с `_count` и устройства с `territory`/`outerTerritory` (`findLayoutDoors`), без N+1. Объявлен
раньше `/:id`, иначе `layout` разбирался бы как номер (400). Размещение — та же форма, что `DeviceItem.placement`.

`TerritoryItem`: `id` (число), `name`, `description`, `deleted`, `deviceCount` — число дверей, у которых зона — зона двери (вторая сторона не считается),
`createdAt`, `updatedAt`.

## Правила

- Имя уникально **среди нескрытых** — частичный unique `territories_name_active_key` (`WHERE deleted_at IS NULL`,
  только в миграции). Скрытую «Склад» можно завести заново; восстановление при занятом имени — `territory.nameTaken`
  (`fieldErrors.name`). `P2002` ловится вокруг всей `withDomainEvents`.
- Сохранение без изменений (имя и описание те же) и восстановление нескрытой ничего не пишут.
- **Скрытие** — под `ADVISORY_LOCKS.accessLayout` (та же блокировка, что у размещения дверей и состава групп,
  ADR-0026, п. 6); зона перечитывается под блокировкой. Используемую зону скрыть нельзя: `findUsage` →
  `{ devices, groups }`, непусто → 409: только двери — `territory.hasDoors`, только группы — `territory.inGroups`, и то и
  другое — `territory.inUse` (`params.devices`, `params.groups` — имена через запятую; аудит 2026-10: один шаблон
  с пустым списком давал «…в группах доступа ()»).
  `devices` — устройства, у которых зона — зона двери **или вторая сторона** (`territory_id` или
  `outer_territory_id`): скрыть нельзя ни ту, ни другую. `groups` — группы со строкой этой зоны (шаг 137). FK `Restrict` из `devices`
  страхует и от физического удаления.
- Журнал: `territory.created/updated/deleted/restored` (`deleted` — «Скрыта зона {name}»), право
  `territories.view`. В `events` — пара `entity_type = 'territory'`, `entity_id` — номер строкой.
- **Перенос двери — изменение доступа** (шаг 138): до сохранения окно размещения показывает, какие группы дверь
  начнёт и перестанет пускать и сколько в них сотрудников (`POST /devices/:id/placement/preview`,
  [devices](devices.md#размещение-двери)); потеря доступа — только с подтверждением, сохранение не блокируется.
  «Убрать из зоны» показывает в подтверждении тот же расчёт.
- `SYNC_RULES`: все `territory.*` → `none` — зона без дверей терминалам ничего не меняет, используемую скрыть нельзя.
- `TerritoriesRepository.findNamesByIdsIncludingDeleted(db, ids)` → `Map<номер, { name, deleted }>` — имена для
  журнала одним запросом на страницу (ADR-0025, п. 8; читает шаг 134). Репозиторий экспортируется из модуля.
