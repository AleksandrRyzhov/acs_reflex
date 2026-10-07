# Шаг 137. Доступ по зонам

**Этап:** 3, фаза P · **Зависит от:** [136], [133] · **Тип:** серверный + UI

## Цель

Строка группы доступа — «зона + расписание + все двери / выбранные двери» вместо «устройство + расписание». Новая
дверь в зоне сразу пускает группы зоны. Существующие группы переносятся так, что **каждый терминал пускает ровно
тех же людей** и ничего не перезаливается.

Прочитай целиком: [ADR-0026](../../adr/0026-access-by-zones.md), [stage3-territories.md](../stage3-territories.md),
шаг [136](136-effective-grants.md). Это самый рискованный шаг этапа: ошибка в переносе или в `effectiveGrantsSql`
сотрёт людей с терминалов при следующей сверке.

## Порядок работы

Делай строго по разделам: 1 → 2 → 3 (сервер зелёный) → 4 (тесты переведены) → 5 (клиент) → 6 (ручная сверка).

## 1. Модель и миграция

### Схема

```prisma
/// Строка группы доступа (ADR-0026): зона + расписание; все двери зоны или выбранные.
/// Одна строка на зону в группе — дверь стоит в одной зоне, у пары «группа, дверь» одно расписание.
model AccessGroupZone {
  accessGroupId String          @map("access_group_id") @db.Uuid
  accessGroup   AccessGroup     @relation(fields: [accessGroupId], references: [id], onDelete: Cascade)
  territoryId   Int             @map("territory_id")
  territory     Territory       @relation(fields: [territoryId], references: [id], onDelete: Restrict)
  scheduleId    String          @map("schedule_id") @db.Uuid
  schedule      Schedule        @relation(fields: [scheduleId], references: [id], onDelete: Restrict)
  allDoors      Boolean         @map("all_doors")
  doors         AccessGroupZoneDoor[]

  /// @@id, а не @@unique: на него ссылается составной FK дверей, а снимок тестовой
  /// схемы (testing/e2e-database.ts) создаёт ограничения раньше индексов.
  @@id([accessGroupId, territoryId])
  @@index([territoryId])
  @@index([scheduleId])
  @@map("access_group_zones")
}

/// Выбранные двери строки группы (all_doors = false).
model AccessGroupZoneDoor {
  accessGroupId String          @map("access_group_id") @db.Uuid
  territoryId   Int             @map("territory_id")
  zone          AccessGroupZone @relation(fields: [accessGroupId, territoryId], references: [accessGroupId, territoryId], onDelete: Cascade)
  deviceId      String          @map("device_id") @db.Uuid
  device        Device          @relation(fields: [deviceId], references: [id], onDelete: Cascade)

  @@id([accessGroupId, territoryId, deviceId])
  @@index([deviceId])
  @@map("access_group_zone_doors")
}
```

Убери `model AccessGroupItem` и связи на него в `AccessGroup`, `Device`, `Schedule`; добавь обратные связи на новые
модели (`AccessGroup.zones`, `Territory.accessGroupZones`, `Schedule.accessGroupZones`, `Device.accessGroupZoneDoors`).

CHECK (в миграции): `access_group_zones` — нет; «у строки с `all_doors` нет дверей» проверяет сервис (между таблицами
CHECK невозможен), тест — ниже.

### Миграция

`bunx --bun prisma migrate dev --create-only --name access_by_zones`. Prisma сгенерирует `DROP TABLE
"access_group_items"` **первым** — переставь руками. Итоговый порядок:

```sql
-- 1. Новые таблицы, индексы и FK — как сгенерировала Prisma.

-- 2. Неразмещённым устройствам из групп — своя зона с именем устройства (ADR-0026, п. 8).
CREATE TEMP TABLE auto_zone_devices ON COMMIT DROP AS
SELECT d.id AS device_id,
       CASE WHEN EXISTS (SELECT 1 FROM territories t WHERE t.name = d.name AND t.deleted_at IS NULL)
            THEN d.name || ' (дверь)' ELSE d.name END AS zone_name
FROM devices d
WHERE d.territory_id IS NULL
  AND EXISTS (SELECT 1 FROM access_group_items i WHERE i.device_id = d.id);

WITH created AS (
  INSERT INTO territories (name, updated_at)
  SELECT zone_name, now() FROM auto_zone_devices
  RETURNING id, name
)
UPDATE devices d SET territory_id = c.id
FROM auto_zone_devices a JOIN created c ON c.name = a.zone_name
WHERE d.id = a.device_id;

-- 3. Строки групп. DISTINCT: две двери одной зоны с одним расписанием — одна строка.
--    Две двери одной зоны в одной группе с РАЗНЫМИ расписаниями — нарушение PK:
--    миграция падает (см. «Если миграция упала»).
INSERT INTO access_group_zones (access_group_id, territory_id, schedule_id, all_doors)
SELECT DISTINCT i.access_group_id, d.territory_id, i.schedule_id, (a.device_id IS NOT NULL)
FROM access_group_items i
JOIN devices d ON d.id = i.device_id
LEFT JOIN auto_zone_devices a ON a.device_id = i.device_id;

-- 4. Размещённые заранее двери — «выбранные двери»: в зоне могут быть двери, которых в группе не было.
INSERT INTO access_group_zone_doors (access_group_id, territory_id, device_id)
SELECT i.access_group_id, d.territory_id, i.device_id
FROM access_group_items i
JOIN devices d ON d.id = i.device_id
WHERE NOT EXISTS (SELECT 1 FROM auto_zone_devices a WHERE a.device_id = i.device_id);

-- 5. Только теперь.
DROP TABLE "access_group_items";
```

Направления у автоматически размещённых дверей — `NULL` («не учитывать»): данные не выдумываем, установщик заполнит.

**Если миграция упала на PK `access_group_zones`** — в группе две двери одной зоны с разными расписаниями. Найти:

```sql
SELECT g.name AS "группа", t.name AS "зона", string_agg(DISTINCT s.name, ', ') AS "расписания"
FROM access_group_items i JOIN devices d ON d.id = i.device_id
JOIN territories t ON t.id = d.territory_id JOIN access_groups g ON g.id = i.access_group_id
JOIN schedules s ON s.id = i.schedule_id
GROUP BY g.name, t.name HAVING count(DISTINCT i.schedule_id) > 1;
```

Развести двери по разным зонам (экран «Территории») и повторить. Этот текст — в `docs/DEV_GUIDE.md`, «Известные
ловушки», и в заметках к выпуску (шаг 84).

## 2. `effectiveGrantsSql` — новое тело

Ровно SQL из ADR-0026, п. 4 (+ сужения `deviceId` → `d.id = …::uuid`, `accessGroupId` → `z.access_group_id = …::uuid`).
Сигнатура и колонки — как на шаге 136: читатели не меняются.

## 3. Сервер

### Группы доступа (`modules/access-groups/`, `shared/src/schemas/access-group.ts`)

```ts
export const accessGroupZoneSchema = z.object({
  territoryId: z.number().int().positive(),
  scheduleId: entityIdSchema,
  allDoors: z.boolean(),
  deviceIds: z.array(entityIdSchema).max(100).default([]),
});
// saveAccessGroupSchema: items → zones: z.array(accessGroupZoneSchema).max(200).default([])
// superRefine: повтор territoryId → issue на zones.<i>.territoryId «Зона уже есть в группе»;
//   allDoors=false и пустой deviceIds → zones.<i>.deviceIds «Выберите двери»;
//   allDoors=true — deviceIds очищается (transform), а не ошибка.
```

`.default([])` — нарочно: ~20 тестов сотрудников создают группы с `items: []`; лишний ключ `items` Zod отбросит, и
эти тесты править не придётся.

Типы ответа:

- `AccessGroupListItem`: вместо `itemCount` — `zoneCount` и `doorCount` (двери по `effectiveGrantsSql`, одним
  `GROUP BY access_group_id` на список);
- `AccessGroupDetail.zones: Array<{ territoryId; territoryName; scheduleId; scheduleName; allDoors; doors: Array<{ deviceId; deviceName }> }>`
  — `doors` у строки «все двери» — текущие двери зоны (то, что пустит), у «выбранных» — выбранные; по имени зоны;
- `AccessGroupReference`: `{ territories: Array<{ id; name; doors: Array<{ id; name }> }>; schedules }` — нескрытые
  зоны с текущими дверями; устройства без зоны в форме не нужны.

Сохранение (`access-groups.service.ts`), в транзакции `withDomainEvents`:

1. создание — `accessGroupsCreate`, затем `accessLayout`; изменение — `accessLayout` (ADR-0026, п. 6);
2. зоны (нескрытые) и расписания — одним запросом на таблицу; нет → `accessGroup.itemReferenceMissing` с
   `fieldErrors['zones.<i>.territoryId' | 'zones.<i>.scheduleId']`;
3. каждая выбранная дверь **сейчас** стоит в зоне строки, иначе новый код `accessGroup.doorNotInZone` (422,
   `Дверь «{name}» уже не в зоне «{zone}» — обновите страницу`, `fieldErrors['zones.<i>.deviceIds']`);
4. ничего не изменилось (сравнить множества строк и дверей) → без записи и события;
5. `deleteMany` строк группы (двери уйдут каскадом), `createMany` строк, `createMany` дверей; `accessGroup.created/updated`.

### Остальные места

- **Размещение** (`DevicePlacementService`, шаг 131): при смене зоны двери — удалить её строки «выбранные двери»
  старой зоны (`deleteMany({ where: { deviceId, territoryId: oldZone } })`) и написать `accessGroup.updated` для
  каждой затронутой группы — в той же транзакции. Комментарий: «иначе при возврате двери доступ воскреснет».
- **Зоны:** `TerritoriesRepository.findUsage().groups` — группы со строкой этой зоны.
- **Расписания** (`schedules.repository.ts`): «используется в группах» и счётчик — по `access_group_zones`;
  счётчик групп — `count(DISTINCT access_group_id)` (одна группа может взять расписание в нескольких зонах), а не
  `_count` связи.
- **Удаление устройства** (`devices.service.ts`, `remove`): «в группах» = группы из `findAccessGroupsUsing` (уже через
  `effectiveGrantsSql`). С `detachAccessGroups=true` — удалить двери устройства из `access_group_zone_doors` и
  `accessGroup.updated` **только** для групп, где дверь была выбрана явно (группы «все двери зоны» не меняются).
  Перехват `isForeignKeyViolation` по `access_group_items_device_id_fkey` больше не нужен — удали его вместе с веткой
  в `prisma-errors.spec.ts`; защиту терминала по-прежнему держит `countAppliedPersonas`.
- **Копирование устройства** (`device-copy.service.ts`, `DeviceCopyForm.tsx`): флаг `accessGroups` теперь значит
  «та же зона»: копия получает размещение источника (зона, вторая сторона, направления) и добавляется в
  `access_group_zone_doors` рядом с источником во всех строках, где он выбран явно. Журнал: `device.placementChanged`
  у копии и `accessGroup.updated` у затронутых групп. Подпись флага в форме — «В ту же зону и группы доступа»
  (словарь). Методы `findAccessGroupItems`/`addToAccessGroups` замени соответствующими.
- **Сидирование** (`activation.seed.ts`): группа «Всегда» без строк — меняется только комментарий.
- `SYNC_RULES`: без изменений (`accessGroup.*` → `all`, `device.placementChanged` → `device`, `territory.*` → `none`).

### Критерий

`grep -rn "access_group_items\|accessGroupItem\|AccessGroupItem" packages/server/src packages/shared/src packages/client/src`
— пусто (кроме текста миграций, они вне `src`).

## 4. Тесты

**Помощник `packages/server/src/testing/access-grants.ts`** — сделай первым:

- `grantDeviceAccess(prisma, { accessGroupId, deviceId, scheduleId })` — если устройство не размещено, создаёт зону
  `t-<первые 8 символов deviceId>` и ставит его туда; добавляет строку группы с `allDoors: false` и дверь (или
  дверь в существующую строку той же зоны);
- `zonesPayload(prisma, items: Array<{ deviceId; scheduleId }>)` — то же для HTTP: размещает устройства и возвращает
  `zones` для `POST/PUT /access-groups`.

Переведи на помощник тесты, создававшие `accessGroupItem` или слали `items: [{ deviceId, scheduleId }]`.
Найти их: `grep -rln "accessGroupItem\|items: \[{" packages/server/src --include=*.spec.ts` (ожидаемо ~26 файлов:
`devices.service.spec.ts`, `device-reconciliation.integration.spec.ts`, `device-sync.integration.spec.ts`,
`sync-executor.integration.spec.ts`, `sync-round-preparer.integration.spec.ts`, `schedules.service.spec.ts`,
`activation.e2e.spec.ts`, `access-groups.slot.spec.ts`, `access-groups.controller.e2e.spec.ts`,
`device-adoption.e2e.spec.ts`, `device-copy.e2e.spec.ts`, `deep-reconcile.e2e.spec.ts`, `device-sync.load.spec.ts`,
`device-resilience.load.spec.ts` и др.). Правка механическая: **смысл проверок не меняй**.

Новые именованные тесты:

- «группа пускает через все двери зоны»;
- «новая дверь в зоне сразу пускает группу зоны» — разместить второе устройство → `effectiveGrantsSql` даёт его;
- «выбранные двери — только они»;
- «дверь без зоны никого не пускает»;
- «дверь, ушедшая в другую зону, перестаёт пускать группу старой зоны и теряет строку выбранных дверей»;
- «не больше одной строки на пару группа-дверь»;
- «выбранная дверь не из зоны строки — accessGroup.doorNotInZone»;
- «зону из группы скрыть нельзя — territory.inUse со списком групп»;
- «расписание из строки группы удалить нельзя»;
- «счётчик групп у расписания — различные группы»;
- «смена зоны двери перераспределяет шаблоны на устройстве» (сверка: группа ушла — шаблон `retiring`);
- «копия устройства встаёт в ту же зону и в те же выбранные двери»;
- «удаление устройства с detach пишет журнал только группам с выбранной дверью».

## 5. Клиент

### Форма группы (`components/access-groups/AccessGroupForm.tsx`)

```
Зоны и расписания
┌───────────────────────────────────────────────────────────────────────┐
│ Зона [Офис ▾]          Расписание [Рабочее время ▾]                  🗑 │
│ (● Все двери (3)  ○ Выбранные)                                         │
│   Главный вход · Задний вход · Турникет 2                              │
├───────────────────────────────────────────────────────────────────────┤
│ Зона [Склад ▾]         Расписание [Всегда ▾]                         🗑 │
│ (○ Все двери (2)  ● Выбранные)                                         │
│   [✓ Ворота] [  Задняя дверь]                                          │
└───────────────────────────────────────────────────────────────────────┘
[+ Добавить зону]                       Группа пускает через 4 двери
```

- Строка — `Paper withBorder p="sm"`: `SimpleGrid cols={{ base: 1, sm: 2 }}` (зона, расписание — `Select`
  searchable; в зоне — только ещё не выбранные в других строках), кнопка удаления строки — `ActionIcon variant="subtle"
  color="red"` с `IconTrash` и `aria-label`.
- `SegmentedControl` «Все двери (N) / Выбранные». «Все» — двери перечислены текстом через « · » (`c="dimmed"`,
  `size="sm"`); «Выбранные» — `Chip.Group multiple` с дверями зоны.
- Зона без дверей — `Text c="orange" size="sm"` «В зоне нет дверей — строка пока никого не пускает».
- Внизу — итог «Группа пускает через N дверей» (уникальные двери всех строк; функция склонения — в словаре).
- Ошибки сервера по путям `zones.<i>.…` — `applyServerFieldErrors`, под своим полем.

### Остальное

- Список групп (`routes/access-groups.tsx`): колонки «Зоны» и «Двери» вместо «Устройства».
- Карточка устройства (шаг 133): у неразмещённого — текст «Дверь не размещена: никого не пускает и направление не
  записывается» `c="orange"`; список устройств — у неразмещённого **принятого** устройства `Badge color="orange"`
  «Без зоны» в колонке «Зона»; экран «Территории» — бейдж «Без зоны» оранжевый при N > 0.
- `SSE_INVALIDATION_MAP`: `accessGroup.*` — добавить `devices.all` (счётчик групп у устройства — давний недочёт) и
  `territories.all`; `device.placementChanged` — добавить `accessGroups.all` (двери строк «все двери» изменились).

## 6. Ручная сверка переноса (обязательна)

На dev-базе с группами, где есть и размещённые, и неразмещённые двери:

1. До `migrate dev`: `psql … -c "COPY (SELECT access_group_id, device_id, schedule_id FROM access_group_items ORDER BY 1,2,3) TO STDOUT" > before.tsv`.
2. `migrate dev`.
3. После: тот же `COPY` по SQL из ADR-0026, п. 4 (`ORDER BY 1,2,3`) → `after.tsv`; `diff before.tsv after.tsv` — пусто.
4. Запустить dev-сервер с подключённым терминалом (192.168.0.125 разрешён): после раунда сверки
   `SELECT count(*) FROM device_personas WHERE updated_at > <момент запуска>` — 0 (ничего не перезаписано).

Результат — в progress-log.

## Ограничения

- Наследования между зонами, приоритетов, нескольких строк одной зоны в группе — нет.
- Предпросмотр «кого начнёт/перестанет пускать» — шаг 138.
- Не трогать `device_templates`/`device_personas` в миграции.

## После

- `bun run test`, `bun run test:load` (по одному: `device-sync`, `device-resilience`), `bun run typecheck`,
  проверка кириллицы.
- `ui:check --route /access-groups` (создать группу с двумя зонами, «выбранные», зона без дверей, ошибка сервера),
  `--route /devices`, `--route /territories`: светлая, тёмная, 390 px.
- Документация: `docs/modules/directories.md` (группы: состав, API), `docs/modules/devices.md` (копирование,
  удаление, сверка — через `effectiveGrantsSql`), `docs/modules/territories.md`, `docs/DATA_MODEL.md`,
  `docs/DATA_FLOW.md` (изменение зоны двери → сверка устройства), `docs/DEV_GUIDE.md` (ловушка миграции).
- `[x]` в PROGRESS, заметка со сверкой, коммит.
