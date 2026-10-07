# Шаг 136. Единая точка «кто куда допущен» (без изменения поведения)

**Этап:** 3, фаза P · **Зависит от:** [131] · **Тип:** серверный, рефакторинг

## Цель

Все места, которые **читают** «какие группы пускает это устройство» и «через какие устройства пускает группа»,
переходят на один SQL-фрагмент `effectiveGrantsSql`. Поведение не меняется: фрагмент пока читает старую таблицу
`access_group_items`. Существующие тесты — проверка, что ничего не сломано. Шаг 137 потом поменяет только тело
фрагмента и таблицы.

Прочитай: [ADR-0026](../../adr/0026-access-by-zones.md), п. 4; [ADR-0019](../../adr/0019-desired-state-reconciliation.md),
п. 5 («кто должен быть на устройстве»).

## Контекст

Ошибка здесь стирает людей с терминалов: сверка удалит каждого, кого фрагмент «не пустит». Поэтому шаг узкий, без
новых таблиц и с жёстким критерием.

Читатели состава групп сейчас (проверь номера строк — они могли сдвинуться):

| Где | Что читает |
|---|---|
| `personas/personas.repository.ts`, `desiredTerminalStateSql` | `JOIN access_group_items i ON i.access_group_id = p.access_group_id AND i.device_id = …` |
| `devices/sync/device-sync.repository.ts`, `reconcileTemplates` | `LEFT JOIN access_group_items i ON i.access_group_id = t.access_group_id AND i.device_id = t.device_id` — расписание шаблона |
| `devices/sync/device-sync.repository.ts`, `findGroupDeviceIds` | устройства группы (шаг 118) |
| `devices/devices.repository.ts`, `findAccessGroupsUsing` | группы устройства — для распределителя шаблонов (`device-template-allocator.ts`) и отказа в удалении |
| `devices/devices.repository.ts`, `findAll`/`findById` | `_count.accessGroupItems` → `DeviceItem.accessGroupCount` |

**Писатели** (`access-groups.repository.ts`, `devices.repository.ts`: `findAccessGroupItems`, `addToAccessGroups`,
`detachFromAccessGroups`; `schedules.repository.ts`: отказ в удалении расписания и `_count`) на этом шаге **не
трогаются** — они меняются вместе с таблицами на шаге 137.

## Что сделать

1. **`modules/access-groups/effective-grants.sql.ts`** — чистая функция без DI:

   ```ts
   /**
    * Who is let in where, now (ADR-0026, п. 4): rows (access_group_id, device_id, schedule_id),
    * at most one per (group, device). The single source for the reconciliation, the templates,
    * the counters and the device's groups — never JOIN the grant tables anywhere else.
    * A subquery, not a WITH: callers embed it into their own WITH. No VIEW: the test schema
    * snapshot does not copy views.
    */
   export function effectiveGrantsSql(scope: { deviceId?: string; accessGroupId?: string } = {}): Prisma.Sql
   ```

   Тело на этом шаге: `SELECT i.access_group_id, i.device_id, i.schedule_id FROM access_group_items i` + условия
   `WHERE` по заданным полям (`::uuid` у каждого параметра). Никаких других колонок.

2. **Переведи читателей** (таблица выше):
   - `desiredTerminalStateSql`: `JOIN (${effectiveGrantsSql({ deviceId })}) g ON g.access_group_id = p.access_group_id`;
   - `reconcileTemplates`: `LEFT JOIN (${effectiveGrantsSql({ deviceId })}) g ON g.access_group_id = t.access_group_id`,
     `g.schedule_id` вместо `i.schedule_id`;
   - `findGroupDeviceIds`: `$queryRaw` по `effectiveGrantsSql({ accessGroupId })`;
   - `findAccessGroupsUsing`: `$queryRaw` — `JOIN access_groups ag ON ag.id = g.access_group_id`, колонки `id, name`.
     В `device-template-allocator.ts` **сохрани** фильтр «только группы, в которых кто-то есть»
     (`findAccessGroupIdsInUse`) и сортировку по имени — комментарий над ними объясняет, зачем;
   - `accessGroupCount`: одно `SELECT device_id, count(*) FROM (${effectiveGrantsSql()}) g GROUP BY device_id` на
     список (не на каждое устройство), карта по id в `toDeviceItem`. Тип `DeviceWithAccessGroupCount` оставь.
3. **Не меняй** ни одного теста, кроме новых ниже. Если старый тест упал — ошибка в переводе, а не в тесте.

## Тесты (новые, `effective-grants.integration.spec.ts`)

- «effectiveGrantsSql повторяет состав групп» — несколько групп и устройств, сравнить множество троек с
  `prisma.accessGroupItem.findMany` (здесь прямое чтение таблицы допустимо — это эталон);
- «сужение по устройству и по группе»;
- «не больше одной строки на пару группа-устройство».

## Готово, когда

- `bun run test`, `bun run test:load` (`device-sync.load.spec.ts`), `bun run typecheck` — зелёные **без правки
  старых тестов**.
- `grep -rn "access_group_items\|accessGroupItem" packages/server/src --include=*.ts | grep -v "\.spec\.ts"` выводит
  только: `effective-grants.sql.ts`, `access-groups.repository.ts`, `devices.repository.ts` (`findAccessGroupItems`,
  `addToAccessGroups`, `detachFromAccessGroups`), `schedules.repository.ts`, `devices.service.ts` (если там
  `include _count` в удалении). Каждое оставшееся — писатель или отказ в удалении, а не «кто куда допущен».

## Ограничения

- Новых таблиц, колонок, миграций нет. Поведение API не меняется.
- Не «улучшай» SQL сверки попутно: только замена JOIN.

## После

- Документация: `docs/modules/devices.md` (раздел синхронизации — «состав групп читается только через
  `effectiveGrantsSql`»), ADR-0019 не переписывать (ADR не правятся) — достаточно ADR-0026.
- `[x]` в PROGRESS, заметка, коммит.
