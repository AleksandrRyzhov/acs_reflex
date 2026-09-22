# Шаг 47. Departments: модель и базовый CRUD

**Фаза:** F · **Зависит от:** [44] · **Тип:** серверный

## Цель

Создание, переименование и удаление подразделений с корректными денормализованными `path` и `depth`. Перемещение — отдельно, на шаге 49; дерево и число вложенных — на шаге 48.

## Контекст

**Модель уже есть.** [`Department`](../../../packages/server/prisma/schema.prisma): `name`, `parentId`, `path`, `depth`, `sortOrder`. У `parentId` стоит `onDelete: Restrict` — узел с детьми БД удалить не даст. В миграции [`core_entities`](../../../packages/server/prisma/migrations/20260921034412_core_entities/migration.sql) уже есть:

- `departments_unique_name_in_parent` и `departments_unique_root_name` — **частичные** уникальные индексы. Имя уникально среди соседей; для корневых узлов индекс отдельный, потому что `NULL <> NULL`;
- `departments_no_self_parent` — `CHECK (parent_id <> id)`. Длинные циклы — забота сервиса (шаг 49).

Миграция **не нужна**.

Решение из [README плана](../README.md#дерево-подразделений): источник истины — `parentId` и рекурсивный CTE. `path` и `depth` — денормализованные поля «только для сортировки». При перемещении они пересчитываются одним `UPDATE` поддерева.

**Формат `path` уже задан сидированием** ([`activation.seed.ts`](../../../packages/server/src/modules/license/activation.seed.ts)): у корня `path = ''` и `depth = 0`, у его ребёнка `path = <id корня>` и `depth = 1`. Отсюда правило: **`path` — id предков от корня до родителя через `/`, без самого узла**; `depth` — число предков. У внука `path = '<rootId>/<childId>'`, `depth = 2`.

Права `departments.view` и `departments.manage`, события `department.created` / `updated` / `deleted` (шаблон `… {name}`) и `AuditTarget.department` уже есть.

## Что сделать

### 1. Чистые функции пути

`modules/departments/department-path.ts`:

```ts
/** Префикс path у потомков узла: путь узла плюс он сам. */
export function descendantsPathPrefix(node: { id: string; path: string }): string {
  return node.path ? `${node.path}/${node.id}` : node.id;
}

/** Глубина по path: '' → 0, 'a' → 1, 'a/b' → 2. */
export function depthFromPath(path: string): number { ... }
```

Путь ребёнка — это `descendantsPathPrefix(parent)`, путь корня — `''`.

Unit-тесты: корень, ребёнок, внук; значения совпадают с тем, что записывает сидирование.

### 2. Блокировка дерева

Всё, что вычисляет `path` по родителю (создание — здесь, перемещение — шаг 49), выполняется под одной транзакционной advisory-блокировкой.

Ключи таких блокировок живут в **одном** файле — `packages/server/src/common/database/advisory-locks.ts`. Два модуля, случайно взявшие одно и то же число, молча делили бы одну очередь, и заметить это по коду одного модуля нельзя:

```ts
/**
 * Ключи pg_advisory_xact_lock. Все в одном месте, чтобы числа не совпали:
 * одинаковый ключ у двух модулей молча выстроил бы их операции в одну очередь.
 * Новый ключ — новая строка здесь, со своим числом.
 */
export const ADVISORY_LOCKS = {
  /** Операции, меняющие структуру дерева подразделений (шаги 47, 49). */
  departmentsTree: 470_001,
} as const;

/** Берёт транзакционную блокировку; снимается сама при коммите или откате. */
export async function takeAdvisoryLock(db: PrismaLike, key: number): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${key}::bigint)`;
}
```

Вызов в сервисе — первой командой транзакции: `await takeAdvisoryLock(tx, ADVISORY_LOCKS.departmentsTree)`. Вне транзакции (`this.prisma`) эта блокировка бессмысленна: она снимется сразу после запроса.

Без блокировки новый узел может получить `path` родителя, которого в ту же секунду переносят (шаг 49), и дерево разойдётся с `parentId`. Блокировка снимается сама при коммите или откате. При 1–7 операторах ожидание незаметно.

Используй именно `$executeRaw`, а не `$queryRaw`: функция возвращает `void`, а колонку такого типа Prisma разобрать не умеет.

### 3. Shared

`shared/src/schemas/department.ts`:

- `createDepartmentSchema = z.object({ name: directoryNameSchema, parentId: entityIdSchema.nullable() })`;
- `renameDepartmentSchema = z.object({ name: directoryNameSchema })` — **без `parentId`**. Переименование узел не перемещает: для перемещения на шаге 49 будет отдельный эндпоинт со своими проверками. Лишние поля Zod по умолчанию отбрасывает, так и должно быть;
- `DepartmentItem { id, name, parentId, path, depth, sortOrder, createdAt, updatedAt }`.

Коды ошибок:

| Код | Статус | Шаблон |
|---|---|---|
| `department.nameTaken` | 409 | `На этом уровне уже есть подразделение «{name}»` (+ `fieldErrors.name`) |
| `department.parentNotFound` | 422 | `Родительское подразделение не найдено — обновите страницу` (+ `fieldErrors.parentId`) |
| `department.hasChildren` | 409 | `Нельзя удалить подразделение «{name}»: в нём есть вложенные подразделения` |

### 4. Модуль `modules/departments/`

| Метод | Путь | Право |
|---|---|---|
| GET | `/departments` | `departments.view` |
| GET | `/departments/:id` | `departments.view` |
| POST | `/departments` | `departments.manage` |
| PUT | `/departments/:id` | `departments.manage` (переименование) |
| DELETE | `/departments/:id` | `departments.manage` |

`GET /departments` возвращает **плоский список всех узлов**, отсортированный по `depth`, `sortOrder`, `name`. Дерево из него собирает клиент (шаг 48).

**Создание** — внутри `withDomainEvents`, по порядку:

1. Взять блокировку дерева.
2. Найти родителя. Если `parentId` задан, а родителя нет, → `department.parentNotFound`.
3. Вычислить `path` и `depth` функциями из пункта 1.
4. `sortOrder` = максимум среди соседей + 1. Гонка здесь безвредна: одинаковый `sortOrder` просто дополнительно сортируется по имени.
5. Вставить узел.
6. Записать событие `department.created`.

`P2002` перехватывай вокруг транзакции → `department.nameTaken`.

**Переименование** — как у устройств: без изменений ничего не записывается; `P2002` → `department.nameTaken`.

**Удаление** — внутри транзакции:

- узла нет → `common.notFound`;
- есть дети → `department.hasChildren`;
- иначе сначала событие, потом удаление.

`P2003` вокруг транзакции (ребёнка добавили между проверкой и удалением) → `department.hasChildren`.

Модуль экспортирует `DepartmentsRepository`: он понадобится персонам (шаги 58 и 63).

### 5. Тесты

Интеграционные (`createIsolatedPrisma`). Каждое правило — отдельный именованный тест:

- **«path и depth потомков: корень, ребёнок, внук»** — значения соответствуют правилу из «Контекста»;
- **«имя уникально среди соседей»** — вторая «Бухгалтерия» под тем же родителем → `department.nameTaken`;
- **«одинаковые имена у разных родителей разрешены»**;
- **«имя уникально среди корневых узлов»** — два корня с одним именем → `department.nameTaken` (проверка частичного индекса для `parent_id IS NULL`);
- **«нельзя удалить подразделение с вложенными»** → `department.hasChildren`, узел остаётся на месте;
- удаление листа: событие `department.deleted` с `departmentId = null` и снапшотом имени;
- **«подразделение не может быть родителем самому себе»** — `UPDATE` через Prisma в обход сервиса отклоняется БД (CHECK);
- `PUT` с `parentId` в теле узел не перемещает;
- несуществующий родитель → `department.parentNotFound` с `fieldErrors.parentId`.

e2e (через `createE2eApp`): каждый эндпоинт без права → 403; невалидный id → 400.

## Ограничения

- Перемещение, CTE и число вложенных не реализовывать — это шаги 48–49. Число сотрудников в подразделении — вообще не забота этого модуля (шаги 58 и 60).
- `path` не использовать как источник истины (например, для поиска поддерева). Источник истины — `parentId`.
- Формат `path` не менять: его уже записало сидирование на всех установках.
- Никаких новых зависимостей.

## Паттерны

- Модуль по образцу `modules/devices/`.
- Транзакцию открывает сервис; блокировка — первая команда внутри неё.
- Ошибки ограничений — хелперы `prisma-errors.ts` из шага 44.

## После

- `bun run test`, `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 47 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Правило формата `path` выглядит мелочью, но на нём держится перемещение на шаге 49: там `path` всего поддерева меняется одной заменой префикса. Если где-то путь запишется в другом формате (с `/` в начале или с самим узлом на конце), шаг 49 будет «работать» до первого переноса ветки глубже двух уровней.
