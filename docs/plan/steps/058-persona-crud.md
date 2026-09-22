# Шаг 58. Persona: CRUD и soft-delete

**Фаза:** G · **Зависит от:** [57] · **Тип:** серверный

## Цель

API сотрудника: создать, прочитать, изменить, мягко удалить. С предупреждением об однофамильцах и с репозиторием, мимо которого удалённый сотрудник не попадёт в выдачу.

## Контекст

Шаг 57 дал модель `Persona`, частичный индекс табельного номера, функции `personaFullName` и `normalizePersonaName`.

Уже есть:

- права `personas.view` / `create` / `update` / `delete` ([каталог](../../../packages/shared/src/permissions/catalog.ts));
- события `persona.created` / `updated` / `deleted` (шаблон `… {fio}`);
- `AuditTarget.persona = { id, fio }`.

Правило CLAUDE.md: **«Мягко удалённые персоны (`deletedAt`) фильтруются только в репозитории. Прямой `prisma.persona.findMany` вне репозитория — ошибка ревью.»** На этом шаге правило начинает проверяться автоматически.

В [`codes.ts`](../../../packages/shared/src/errors/codes.ts) уже есть поле `confirmable` и функция `isConfirmable`, а `ErrorResponse.confirmable` доходит до клиента: «операцию можно повторить с флагом подтверждения». Комментарий в `isConfirmable` обещает первую такую ошибку, `persona.fioExists`, на шаге 57. На деле она появляется здесь — поправь комментарий.

Справочные данные для формы отдаются приёмом шага 54: эндпоинт модуля-потребителя под его правом `view`.

## Что сделать

### 1. Shared

`shared/src/schemas/persona.ts`:

```ts
const namePart = (required: string) =>
  z.string().trim().min(1, required).max(100, 'Не длиннее 100 символов')
   .regex(/^[\p{L}\s'’-]+$/u, 'Допустимы буквы, пробел, дефис и апостроф');

const optionalText = (max: number) =>
  z.string().trim().max(max, `Не длиннее ${max} символов`).nullish().transform((v) => v || null);

export const savePersonaSchema = z.object({
  lastName: namePart('Укажите фамилию'),
  firstName: namePart('Укажите имя'),
  middleName: /* необязательное: пустая строка или пробелы → null, иначе правила namePart */,
  personnelNumber: optionalText(32),
  departmentId: entityIdSchema,
  accessGroupId: entityIdSchema,
  positionId: entityIdSchema.nullish().transform((v) => v ?? null),
  phone: optionalText(32) /* + только цифры, пробел, + ( ) - */,
  note: optionalText(1000),
  /** Повтор запроса после persona.fioExists — «да, это другой человек». */
  confirmDuplicateFio: z.boolean().optional(),
});
```

Схема одна для создания и изменения: `PUT` — полная замена, как в справочниках. Unit-тест: отчество из одних пробелов превращается в `null`, а не в ошибку «Укажите…».

Типы:

- `PersonaDetail { id, lastName, firstName, middleName, fio, personnelNumber, department: { id, name }, position: { id, name } | null, accessGroup: { id, name }, phone, note, createdAt, updatedAt }`;
- `PersonaReference { departments: Array<{ id, name, parentId, sortOrder }>, positions: Array<{ id, name }>, accessGroups: Array<{ id, name }> }`;
- `PersonaDepartmentCounts = Record<string, number>`.

Коды:

| Код | Статус | Шаблон | params |
|---|---|---|---|
| `persona.fioExists` | 409, **`confirmable: true`** | `Сотрудник «{fio}» уже есть` | `fio`, `personaId` (первый найденный), `count` |
| `persona.personnelNumberTaken` | 409 | `Табельный номер {personnelNumber} уже занят — владелец: {fio}` | `personnelNumber`, `fio`, `personaId` + `fieldErrors.personnelNumber` |
| `persona.referenceNotFound` | 422 | `Подразделение, должность или группа доступа не найдены — обновите страницу` | + `fieldErrors` на поле, ссылка которого пропала |

### 2. `PersonasRepository` — единственная дверь в таблицу

`modules/personas/personas.repository.ts`.

- **Каждый** метод чтения фильтрует `deletedAt: null`, если в названии метода явно не сказано иное. Таких исключений на этом шаге нет — они появятся на шаге 78.
- `searchName` вычисляет **сам репозиторий** в `create` и `update` из полей имени. Снаружи его не передают.

Методы:

- `findById`;
- `create`, `update`, `softDelete`;
- `findActiveByName(db, searchName, excludeId?)` — до 5 записей;
- `findActiveByPersonnelNumber`;
- `countActiveByDepartment` — `groupBy` по `departmentId`.

**Автоматическая проверка правила.** Тест `personas.repository-guard.spec.ts` обходит `packages/server/src/**/*.ts` (кроме `*.spec.ts` и каталога `src/testing/`). Он падает, если где-то, кроме `personas.repository.ts`, встречается:

- обращение к модели сотрудника: `/\.persona\.(find|count|aggregate|groupBy|create|update|upsert|delete)/`;
- сырой SQL по таблице: `/\b(FROM|JOIN|UPDATE|INTO)\s+"?personas"?\b/i`.

Первое выражение не должно цеплять `personaCard`, `personaPlate` и т. п. — проверь это отдельным ожиданием в тесте. Сообщение о падении должно содержать имя файла и номер строки.

### 3. Сервис и контроллер

Файлы в `modules/personas/`: `personas.service.ts`, `personas.controller.ts`, `personas.module.ts`. Модуль импортирует `AuthModule`, `PermissionsModule`, `AuditModule`, `DepartmentsModule`, `PositionsModule`, `AccessGroupsModule`; последние три экспортируют свои репозитории.

| Метод | Путь | Право |
|---|---|---|
| GET | `/personas/reference` | `personas.view` |
| GET | `/personas/department-counts` | `personas.view` |
| GET | `/personas/:id` | `personas.view` |
| POST | `/personas` | `personas.create` |
| PUT | `/personas/:id` | `personas.update` |
| DELETE | `/personas/:id` | `personas.delete` |

Статические маршруты объявляй **выше** `:id` (см. шаг 54). Список `GET /personas` — на шаге 59.

**Создание:**

1. Если `confirmDuplicateFio` не `true` — вызвать `findActiveByName(normalizePersonaName(dto))`. Если кто-то найден → `persona.fioExists` с `personaId` первого и `count`. Проверка идёт **до транзакции**: это предупреждение, а не инвариант, и гонка здесь не важна.
2. В транзакции (`withDomainEvents`):
   1. проверить, что существуют подразделение, группа и должность (если задана). Иначе → `persona.referenceNotFound` с `fieldErrors` на поле;
   2. если табельный номер занят активным сотрудником → `persona.personnelNumberTaken` с владельцем;
   3. вставить сотрудника;
   4. записать событие `persona.created` с `target: { persona: { id, fio } }`.
3. Вокруг транзакции:
   - `P2002` по индексу табельного номера → перечитать владельца и бросить `persona.personnelNumberTaken`;
   - `P2003` → `persona.referenceNotFound` без `fieldErrors`.

**Изменение:**

- активного сотрудника нет → `common.notFound`;
- однофамильцев проверяй, только если нормализованное ФИО изменилось;
- ничего не изменилось → ничего не записывай и событие не создавай;
- иначе — как при создании, событие `persona.updated`.

**Удаление (мягкое):**

- активного сотрудника нет → `common.notFound`;
- `deletedAt = now()`, событие `persona.deleted`;
- строка остаётся в таблице; повторное удаление → 404.

**`reference`**: подразделения — плоским списком (для `buildDepartmentTree`), должности и группы — по имени. Данные берутся через экспортированные репозитории соответствующих модулей.

**`department-counts`**: `{ [departmentId]: число активных сотрудников }`, только прямые. Сумму по поддереву посчитает клиент по дереву.

### 4. Тесты

Интеграционные и e2e (`createE2eApp`), каждое правило — именованный тест:

- создание: сотрудник появился, событие `persona.created` содержит `personaId`, а `personaNameSnapshot` равен полному ФИО;
- **«однофамилец — предупреждение, а не запрет»**: без флага → 409 `persona.fioExists`, в ответе `confirmable: true` и `params.personaId`; с `confirmDuplicateFio: true` → сотрудник создан;
- **«проверка однофамильцев не видит удалённых»**;
- **«проверка однофамильцев не зависит от регистра и ё»**: «Фёдоров» и «ФЕДОРОВ» — однофамильцы;
- `persona.personnelNumberTaken` с `params.personaId` владельца и `fieldErrors.personnelNumber`;
- `persona.referenceNotFound` с `fieldErrors.departmentId` для несуществующего подразделения;
- **«удалённый сотрудник не читается»**: после `DELETE` запрос `GET /:id` → 404, а строка в БД есть и у неё заполнен `deletedAt`;
- изменение без изменений не пишет событие;
- **`/reference` доступен с одним `personas.view`**, без прав на справочники; `GET /personas/reference` → 200, а не 400;
- `department-counts` не считает удалённых;
- `personas.repository-guard.spec.ts` зелёный;
- каждый эндпоинт без права → 403; невалидный id → 400.

## Ограничения

- Не делать здесь то, что запланировано на другие шаги:
  - список, поиск, сортировка — шаг 59;
  - фильтры — шаг 63;
  - идентификаторы — шаги 65–68;
  - восстановление удалённых и просмотр корзины — шаг 78;
  - история изменений — фаза H.
- Никаких `prisma.persona.*` вне репозитория — даже «только прочитать».
- `searchName` не принимается из запроса и не отдаётся в ответе.
- Никаких новых зависимостей.

## Паттерны

- Транзакции и аудит — `_PATTERNS.md`; ошибки ограничений — `prisma-errors.ts`.
- Справочные данные формы — через `reference` под правом потребителя (шаг 54).

## После

- `bun run test`, `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 58 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

На шаге 78 восстановление столкнётся с последствием частичного индекса: пока сотрудник был удалён, его табельный номер могли выдать другому. Менять решение здесь из-за этого не нужно. Но когда дойдёт до восстановления, не прячь `P2002` в общую ошибку 500.
