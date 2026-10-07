# Шаг 131. Размещение устройства (сервер)

**Этап:** 3, фаза P · **Зависит от:** [130] · **Тип:** серверный

## Цель

Устройство (одна дверь) получает размещение: зону двери, вторую сторону и направления терминала и кнопки. Пока это
только настройка — в события её запишет шаг 134, доступ от неё начнёт зависеть на шаге 137.

Прочитай: [ADR-0025](../../adr/0025-territories-and-door-placement.md), п. 4; [stage3-territories.md](../stage3-territories.md),
«Модель данных → devices».

## Контекст

У терминала F-KD-3323PMC одно реле и одна дверь. Проход идёт из двух источников:

- **терминал** — лицо, карта, QR, пин: пускает в одну сторону (обычно вход);
- **кнопка выхода** — с другой стороны двери: выпускает. Человека у нажатия нет.

Поэтому у двери четыре настройки: зона двери, вторая сторона (`NULL` — снаружи) и куда пускает каждый источник
относительно зоны двери: `in` — со второй стороны в зону, `out` — из зоны на вторую сторону, `NULL` — не учитывать.

**Истории размещений нет** (решение заказчика): новое размещение действует с момента сохранения, прошлое не трогается
— его направление будет записано в самих событиях (шаг 134).

## Что сделать

### 1. Модель и миграция

В `model Device`:

```prisma
  /// Размещение двери (этап 3, ADR-0025, п. 4). territoryId NULL — не размещено.
  territoryId       Int?       @map("territory_id")
  territory         Territory? @relation("DeviceTerritory", fields: [territoryId], references: [id], onDelete: Restrict)
  /// Вторая сторона двери; NULL — снаружи.
  outerTerritoryId  Int?       @map("outer_territory_id")
  outerTerritory    Territory? @relation("DeviceOuterTerritory", fields: [outerTerritoryId], references: [id], onDelete: Restrict)
  /// Куда пускает терминал относительно зоны двери: in / out; NULL — не учитывать. CHECK в миграции.
  terminalDirection String?    @map("terminal_direction")
  /// То же для кнопки выхода.
  buttonDirection   String?    @map("button_direction")
```

В `model Territory` — обратные связи `doors Device[] @relation("DeviceTerritory")` и
`outerDoors Device[] @relation("DeviceOuterTerritory")`. Индексы `@@index([territoryId])`, `@@index([outerTerritoryId])`.

`migrate dev --create-only --name device_placement`, допиши руками:

```sql
ALTER TABLE "devices" ADD CONSTRAINT "devices_placement" CHECK (
  ("territory_id" IS NOT NULL OR ("outer_territory_id" IS NULL AND "terminal_direction" IS NULL AND "button_direction" IS NULL))
  AND ("outer_territory_id" IS NULL OR "outer_territory_id" <> "territory_id")
  AND ("terminal_direction" IS NULL OR "terminal_direction" IN ('in', 'out'))
  AND ("button_direction" IS NULL OR "button_direction" IN ('in', 'out'))
);
```

### 2. Shared

`shared/src/schemas/territory.ts`:

```ts
export const PLACEMENT_DIRECTIONS = ['in', 'out'] as const;
export type PlacementDirection = (typeof PLACEMENT_DIRECTIONS)[number];

/** Зона в ответах: скрытая — с пометкой (события и двери ссылаются на неё навсегда). */
export interface TerritoryRef { id: number; name: string; deleted: boolean }

export interface DevicePlacement {
  territory: TerritoryRef;
  /** null — снаружи. */
  outer: TerritoryRef | null;
  terminalDirection: PlacementDirection | null;
  buttonDirection: PlacementDirection | null;
}
```

`shared/src/schemas/device.ts`: `DeviceItem.placement: DevicePlacement | null` (`null` — не размещено) и

```ts
export const saveDevicePlacementSchema = z.object({
  territoryId: z.number().int().positive().nullable(),
  outerTerritoryId: z.number().int().positive().nullable(),
  terminalDirection: z.enum(PLACEMENT_DIRECTIONS).nullable(),
  buttonDirection: z.enum(PLACEMENT_DIRECTIONS).nullable(),
}).superRefine(/* territoryId null ⇒ остальные null (issue на territoryId: 'Выберите зону двери');
                  outerTerritoryId === territoryId ⇒ issue на outerTerritoryId: 'Вторая сторона совпадает с зоной двери' */);
```

`TerritoryItem.deviceCount` (шаг 130) — теперь число дверей, где зона — зона двери.

Текст для журнала и интерфейса — в `messages/ui.ts`, секция `territories`:

- `outside: 'Снаружи'`;
- `movement(from: string | null, to: string | null)` → `«Снаружи → Офис»` (`null` → `outside`);
- `placementSummary(p: { zone; outer; terminal; button })` → `«дверь Офиса со стороны «Снаружи»: терминал — вход, кнопка — выход»`;
  у не размещённого — `'не размещено'`; `NULL` направления — `«не учитывается»`.

Событие `device.placementChanged` (группа `devices`, `requiredPermission: 'devices.view'`, шаблон
`Изменено размещение устройства {name}: {placement}`), `{placement}` — `placementSummary(...)`.

Коды ошибок:

| Код | Статус | Шаблон | Что ещё |
|---|---|---|---|
| `device.placementZoneMissing` | 422 | `Зона не найдена или скрыта — обновите страницу` | `fieldErrors` на `territoryId` или `outerTerritoryId` |

### 3. Сервер

- `PUT /devices/:id/placement` — `devices.manage`, тело `saveDevicePlacementSchema`, ответ `DeviceItem`. Маршрут — в
  `devices.controller.ts` рядом с `:id/passage-photos`.
- Сервис — `modules/devices/placement/device-placement.service.ts` (+ регистрация в `devices.module.ts`). Образец
  транзакции — `DevicesService.setPassagePhotos` (`devices.service.ts`): `withDomainEvents` + `audit.write`.
  Внутри транзакции:
  1. `takeAdvisoryLock(tx, ADVISORY_LOCKS.accessLayout)` — ключ из шага 130;
  2. загрузить устройство (`common.notFound`, если нет) и зоны из тела одним запросом; зона отсутствует или скрыта →
     `device.placementZoneMissing` с `fieldErrors` на своё поле;
  3. ничего не изменилось → без записи и без события;
  4. `update` четырёх колонок; `audit.write` с `type: 'device.placementChanged'`, `target.device`.
- `DevicesRepository.findAll/findById` подтягивают `territory` и `outerTerritory` (`select: { id, name, deletedAt }`)
  — одним запросом с `include`, не N+1. `toDeviceItem` собирает `placement`.
- `SYNC_RULES['device.placementChanged'] = 'device'` с комментарием: «с шага 137 зона двери решает, кого она пускает
  (ADR-0026); до него — лишний раунд одного устройства, безвредно».
- `TerritoriesRepository.findUsage` (шаг 130) — список дверей теперь настоящий: устройства, у которых зона —
  `territory_id` **или** `outer_territory_id`. Скрыть зону, которая где-то вторая сторона, тоже нельзя.

### 4. Тесты

`device-placement.service.spec.ts` (интеграционный):

- «размещение сохраняется и пишет device.placementChanged с описанием»;
- «повторное сохранение того же размещения ничего не пишет»;
- «снять с зоны — все четыре колонки NULL»;
- «CHECK: направление без зоны отвергается БД» — прямой `prisma.device.update` → `expectRejects`;
- «CHECK: вторая сторона равна зоне — отказ БД»;
- «скрытая зона — device.placementZoneMissing с fieldErrors.territoryId»;
- «зону, где стоит дверь, скрыть нельзя — territory.inUse со списком дверей»;
- «зону — вторую сторону двери скрыть нельзя».

e2e (`devices.controller.e2e.spec.ts` или новый `device-placement.e2e.spec.ts`): без `devices.manage` → 403;
`GET /devices/:id` отдаёт `placement` с именами; `GET /territories` — `deviceCount`.

## Ограничения

- Не писать направление в события — шаг 134. Не трогать группы доступа и сверку — шаги 136–137.
- Никакой истории размещений и «исправления с даты» — заказчик отказался.
- Копирование устройства размещение пока **не копирует** (новая дверь — не размещена); это изменит шаг 137.

## После

- `bun run test`, `bun run typecheck` — зелёные.
- Документация: `docs/modules/devices.md` (раздел про размещение, маршрут), `docs/modules/territories.md`
  (`deviceCount`, правило «используемую зону скрыть нельзя»), `docs/DATA_MODEL.md` (колонки `devices`, CHECK).
- `[x]` на шаге 131 в PROGRESS, заметка в progress-log, коммит.
