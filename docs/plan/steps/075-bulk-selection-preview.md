# Шаг 75. Массовые операции: отбор и предпросмотр

**Фаза:** H · **Зависит от:** [63, 72] · **Тип:** shared + серверный

## Цель

Сервер умеет ответить на вопрос «кого и как изменит массовая операция», ничего не меняя. Например: «у кого НЕ должность „Охранник“ ИЛИ срок доступа истёк — сменить группу доступа на „Ночная смена“» → «изменится 120 сотрудников, ещё 7 уже в этой группе; вот первые двадцать: было → станет».

Само применение — шаг 76, страница — шаг 77.

## Контекст

**Как оператор задаёт операцию** (решение владельца продукта). Страница «Массовое изменение» читается как фраза:

> Обновить тех, у кого [не] [группа доступа ▾] [Общая, Гости ▾]
> [И / ИЛИ] у кого [не] [срок доступа ▾] [истёк ▾]      ← необязательные доп. условия
> Изменить [группу доступа ▾] на [Ночная смена ▾]      ← или «Удалить сотрудников»

- Условий одно или несколько, между ними — «И» или «ИЛИ». **«И» связывает сильнее «ИЛИ»**, как в SQL: «A и B или C» = «(A и B) или C».
- Фильтр и поиск, выставленные в списке сотрудников, на отбор **не влияют**: кого затронуть, решают только условия на странице.
- Операции: сменить группу доступа, подразделение, должность, срок доступа или удалить сотрудников. Удаление и право на него — шаг 76.

**Одно условие — это одно измерение фильтра шага 63.** «У кого не должность X» — то же самое, что фильтр списка `pos=ex:X`. Поэтому каждое условие переводится в `PersonaFilter` и дальше идёт через `PersonaFilterService.toWhere` — **единственный** путь от фильтра к SQL (шаг 63). Так ловушка с `NULL` («не охранник» должно включать тех, у кого должности нет) уже решена, и второй раз её решать не нужно.

**Предпросмотр обязан совпасть с результатом** (сценарий приёмки №5). Поэтому:

- предпросмотр и применение (шаг 76) считают план **одной** функцией `PersonaBulkPlanner.plan`;
- предпросмотр возвращает `today` — дату, на которую считались условия по сроку. Применение пересчитает на ту же дату, и переход через полночь между двумя кнопками ничего не сдвинет (шаг 63 для этого и сделал `today` параметром);
- предпросмотр возвращает `fingerprint` — отпечаток списка затрагиваемых. Применение сверит его со своим списком и при расхождении откажет.

**Что уже есть:**

- `PersonaFilterService.toWhere(db, filter, today)` и `buildPersonaFilterWhere` — шаг 63;
- `PersonaState`, `personaState`, `PersonaLabelsLoader`, `diffPersona` — шаг 72;
- право `personas.bulk` (включает `personas.view` и `personas.update`);
- `localDateString` — в `shared/src/personas/validity.ts`.

## Что сделать

### 1. Shared: условия

Новый файл `shared/src/schemas/persona-bulk.ts`, экспорт — из `index.ts`:

```ts
export const BULK_MAX_PERSONAS = 5000;
export const BULK_MAX_CONDITIONS = 10;
export const BULK_PREVIEW_SAMPLE_SIZE = 20;

const conditionBase = {
  /** Связка с предыдущим условием. У первого — всегда 'and' и ни на что не влияет. */
  join: z.enum(['and', 'or']),
  /** «у кого НЕ …». */
  negate: z.boolean(),
};

export const bulkConditionSchema = z.discriminatedUnion('field', [
  z.object({ ...conditionBase, field: z.literal('accessGroup'), ids: z.array(entityIdSchema).min(1).max(128) }),
  z.object({
    ...conditionBase,
    field: z.literal('department'),
    ids: z.array(entityIdSchema).min(1).max(100),
    withDescendants: z.boolean(),
  }),
  z.object({
    ...conditionBase,
    field: z.literal('position'),
    ids: z.array(z.union([entityIdSchema, z.literal(NO_POSITION)])).min(1).max(100),
  }),
  z.object({ ...conditionBase, field: z.literal('validity'), statuses: z.array(z.enum(VALIDITY_STATUSES)).min(1).max(3) }),
]);
export type BulkCondition = z.infer<typeof bulkConditionSchema>;

export const bulkConditionsSchema = z
  .array(bulkConditionSchema)
  .min(1, 'Добавьте хотя бы одно условие')
  .max(BULK_MAX_CONDITIONS)
  .superRefine(/* conditions[0].join !== 'and' → issue на [0, 'join'] */);

/** «И» связывает сильнее «ИЛИ»: [A, И B, ИЛИ C] → [[A, B], [C]]. Внешний массив — «ИЛИ», внутренний — «И». */
export function groupBulkConditions(conditions: readonly BulkCondition[]): BulkCondition[][];
```

Лимиты `ids` те же, что у `personaFilterSchema`: условие превращается в фильтр, и схема фильтра не должна отклонить то, что пропустила схема условия.

### 2. Shared: операции

Вынеси проверку даты срока из `savePersonaSchema` в экспортируемую `validityDateSchema` (строка `'ГГГГ-ММ-ДД'` в диапазоне `VALIDITY_MIN_DATE…VALIDITY_MAX_DATE`) и используй её в обоих местах. Вторая копия правила разойдётся с первой.

```ts
/** Что сделать с датой срока: не трогать / установить / снять ограничение. */
const dateChangeSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('keep') }),
  z.object({ mode: z.literal('set'), date: validityDateSchema }),
  z.object({ mode: z.literal('clear') }),
]);

const updateOperations = [
  z.object({ kind: z.literal('accessGroup'), accessGroupId: entityIdSchema }),
  z.object({ kind: z.literal('department'), departmentId: entityIdSchema }),
  /** null — снять должность. */
  z.object({ kind: z.literal('position'), positionId: entityIdSchema.nullable() }),
  z.object({ kind: z.literal('validity'), validFrom: dateChangeSchema, validUntil: dateChangeSchema }),
] as const;

export const bulkUpdateOperationSchema = z.discriminatedUnion('kind', [...updateOperations]).superRefine(checkValidity);
export const bulkOperationSchema = z
  .discriminatedUnion('kind', [...updateOperations, z.object({ kind: z.literal('delete') })])
  .superRefine(checkValidity);
```

`checkValidity` — только для `kind: 'validity'`:

- обе даты `keep` → ошибка «Выберите, что изменить в сроке доступа»;
- обе `set` и начало позже конца → ошибка на `validUntil`, как в `savePersonaSchema`: «Окончание срока раньше начала».

Если одна дата `keep`, а другая меняется, итог у каждого сотрудника свой. Его проверяет план (п. 5, «конфликты»), а не схема.

```ts
export const bulkPreviewRequestSchema = z.object({
  conditions: bulkConditionsSchema,
  operation: bulkOperationSchema,
});

export type BulkUpdateOperation = z.infer<typeof bulkUpdateOperationSchema>;
export type BulkOperation = z.infer<typeof bulkOperationSchema>;
export type BulkPreviewDto = z.infer<typeof bulkPreviewRequestSchema>;
```

Тип ответа:

```ts
export interface BulkPreviewItem {
  id: string;
  fio: string;
  /** Текущее подразделение — путь. */
  department: string;
  /** Что изменится; у удаления — пусто. */
  changes: PersonaFieldChange[];
}

export interface BulkConflictItem {
  id: string;
  fio: string;
  /** Срок после операции — начало позже окончания. */
  validFrom: string;
  validUntil: string;
}

export interface BulkPreview {
  /** Дата, на которую считались условия по сроку. Вернуть в применение (шаг 76). */
  today: string;
  /** Отпечаток затрагиваемых. Вернуть в применение: не совпадёт — 409. */
  fingerprint: string;
  matchedCount: number;
  affectedCount: number;
  /** Подошли под условия, но уже с целевым значением — операция их не тронет. */
  unchangedCount: number;
  conflictCount: number;
  /** Первые BULK_PREVIEW_SAMPLE_SIZE затрагиваемых — по ФИО. */
  sample: BulkPreviewItem[];
  conflictSample: BulkConflictItem[];
  /** Только для удаления: сколько пропусков будет отозвано. */
  revoked: { cards: number; plates: number; pins: number } | null;
}
```

Код ошибки:

| Код | Статус | Шаблон | params |
|---|---|---|---|
| `persona.bulkTooLarge` | 422 | `Под условия попадает сотрудников: {count} — за один раз можно не больше {max}. Уточните условия` | `count`, `max` |

Форма «сотрудников: {count}», а не «{count} сотрудников» — чтобы не склонять числительное в шаблоне.

### 3. Условие → фильтр → SQL

`modules/personas/bulk/bulk-condition.ts` — чистая функция:

```ts
/** Одно условие → фильтр с одним измерением. null — условию не удовлетворяет никто. */
export function bulkConditionToFilter(condition: BulkCondition): PersonaFilter | null;
```

| `field` | `negate: false` | `negate: true` |
|---|---|---|
| `accessGroup` | `{ accessGroups: { mode: 'include', ids } }` | то же с `mode: 'exclude'` |
| `department` | `{ departments: { mode: 'include', ids, withDescendants } }` | `mode: 'exclude'` |
| `position` | `{ positions: { mode: 'include', ids } }` | `mode: 'exclude'` |
| `validity` | `{ validity: statuses }` | `{ validity: <остальные статусы> }`; если остальных нет → `null` |

У срока в фильтре нет режима «кроме»: три статуса и так делят всех (шаг 63). Поэтому «у кого срок НЕ истёк» — это «действует или ещё не начался».

`PersonaFilterService.toBulkWhere(db, conditions, today)`:

```ts
const groups = groupBulkConditions(conditions);
// каждое условие: filter === null ? { id: { in: [] } } : await this.toWhere(db, filter, today)
return { OR: groups.map((group) => ({ AND: <условия группы> })) };
```

`{ id: { in: [] } }` — «никто»: на пустой `in` Prisma отвечает пустым результатом. Условие `deletedAt: null`, как и раньше, добавляет репозиторий.

### 4. Операция над состоянием

`modules/personas/bulk/bulk-operation.ts` — чистая функция:

```ts
/** Каким станет сотрудник после операции. Удаление сюда не приходит. */
export function applyBulkOperation(state: PersonaState, operation: BulkUpdateOperation): PersonaState;
```

Для срока: `keep` — прежнее значение, `set` — `date`, `clear` — `null`.

### 5. План

`modules/personas/bulk/persona-bulk.planner.ts`, `PersonaBulkPlanner` (Injectable):

```ts
export interface BulkPlanItem {
  persona: PersonaWithReferences;
  /** Изменения полей; у удаления — пусто. */
  changes: PersonaFieldChange[];
}

export interface BulkPlan {
  matched: number;
  /** Кого операция изменит (при удалении — всех подошедших), по ФИО. */
  affected: BulkPlanItem[];
  unchanged: number;
  /** Срок доступа: у кого после операции начало окажется позже конца. */
  conflicts: Array<{ persona: PersonaWithReferences; after: PersonaState }>;
  labels: PersonaLabels;
  fingerprint: string;
}

/** `where` собирает вызывающий: предпросмотр — из условий, применение (шаг 76) — из условий и заблокированных id. */
async plan(db: PrismaLike, where: Prisma.PersonaWhereInput, operation: BulkOperation): Promise<BulkPlan>;
```

Порядок:

1. `count(db, where)` больше `BULK_MAX_PERSONAS` → `persona.bulkTooLarge`. Проверка идёт **до** загрузки строк: тысячи лишних строк на Pi не читаются.
2. `rows = repository.findForBulk(db, where)` — новый метод `PersonasRepository`: `deletedAt: null`, `include: referenceInclude`, сортировка `searchName`, затем `id`.
3. `labels = labelsLoader.load(db)`.
4. Для операций изменения — проверить, что цель существует: группа, подразделение, должность (если не `null`). Проверяй через `findById` соответствующего репозитория, **не** через `labels`: подпись для несуществующего id бросает ошибку разработчика (шаг 72), и оператор получит 500 вместо понятного ответа. Цели нет → `persona.referenceNotFound` с `fieldErrors` на поле операции, например `'operation.accessGroupId'`: `ZodValidationPipe` называет поля тела так же.
5. Для каждой строки:
   - удаление: в `affected` с пустыми `changes`;
   - иначе `before = personaState(row)`, `after = applyBulkOperation(before, operation)`:
     - если у `after` обе даты заданы и `validFrom > validUntil` → в `conflicts`;
     - иначе `changes = diffPersona(before, after, labels)`: пусто → `unchanged += 1`, иначе → в `affected`.
6. `fingerprint = bulkFingerprint(affected.map((item) => item.persona.id))`.

`modules/personas/bulk/bulk-fingerprint.ts`:

```ts
/** sha256 от отсортированных id через запятую, hex. От порядка входа не зависит. */
export function bulkFingerprint(ids: readonly string[]): string;
```

### 6. Предпросмотр

`modules/personas/bulk/persona-bulk.service.ts`, метод `preview(dto)`:

1. `today = localDateString(new Date())`;
2. `where = filters.toBulkWhere(this.prisma, dto.conditions, today)`;
3. `plan = planner.plan(this.prisma, where, dto.operation)`;
4. ответ `BulkPreview`:
   - `sample` — первые `BULK_PREVIEW_SAMPLE_SIZE` из `affected`: `fio` — `personaFullName`, `department` — `labels.department(departmentId)`;
   - `conflictSample` — первые из `conflicts` с датами «после»;
   - `revoked` — только для удаления: сумма карт (`persona.cards.length`), номеров и число сотрудников с пином (`_count.pins > 0`).

Предпросмотр **ничего не пишет** и транзакцию не открывает.

Контроллер `modules/personas/bulk/persona-bulk.controller.ts`, `@Controller('personas/bulk')`:

| Метод | Путь | Право |
|---|---|---|
| POST | `/personas/bulk/preview` | `personas.bulk` (+ `CsrfGuard`) |

- `POST`, а не `GET`: условия — вложенная структура, в строке запроса её пришлось бы кодировать.
- `@HttpCode(HttpStatus.OK)`: Nest по умолчанию отвечает на `POST` кодом 201, а здесь ничего не создаётся.
- Удаление в предпросмотре требует только `personas.bulk`: предпросмотр ничего не меняет. Право на удаление проверит применение (шаг 76).

Зарегистрируй планировщик, сервис и контроллер в `PersonasModule`.

### 7. Тесты

Unit (`shared`):

- `groupBulkConditions`: одно условие; «A и B»; «A или B»; **«A и B или C» → `[[A, B], [C]]`**; «A или B и C» → `[[A], [B, C]]`;
- схемы: пустой список условий; у первого `join: 'or'`; 11 условий; срок с двумя `keep`; `set` с началом позже конца; дата `2038-01-01`; неизвестный `kind` — все отклоняются.

Unit (сервер): `bulkConditionToFilter` — каждое поле в обоих режимах; «срок НЕ (действует, истёк)» → `['pending']`; «срок НЕ (все три)» → `null`. `applyBulkOperation` — каждая операция, `keep`/`set`/`clear`. `bulkFingerprint` не зависит от порядка.

Интеграционные (реальная БД), каждое правило — именованный тест:

- **«И связывает сильнее ИЛИ»**: набор данных, где «(A и B) или C» и «A и (B или C)» дают разных людей. План отбирает первых;
- **«отбор массовой операции совпадает с фильтром списка»**: для каждого поля в обоих режимах id из плана совпадают с id из `PersonasService.list` с тем же фильтром (`pageSize: 100`, данных в тесте меньше);
- **«„у кого не должность X“ включает сотрудников без должности»**;
- **«отрицание подразделения с вложенными исключает всё поддерево»**;
- **«„у кого срок не истёк“ — действующие и ещё не начавшиеся»**; при переданном `today`, а не сегодняшнем;
- **«сотрудник с целевым значением не затрагивается»**: `unchangedCount` верный, в `sample` его нет;
- **«удалённые не попадают в отбор»**;
- **«конфликт срока не попадает в затрагиваемых»**: у сотрудника `validFrom = 2026-06-01`, операция «окончание — установить 2026-05-01, начало — не трогать» → он в `conflicts`, `conflictCount = 1`;
- **«предпросмотр удаления считает отзываемые пропуска»**: `revoked` совпадает с числом карт, номеров и пинов у отобранных;
- **«отпечаток меняется вместе с составом»**: добавили подходящего сотрудника — отпечаток другой; изменили затронутому телефон — прежний;
- **«больше 5000 — отказ»**: 5001 сотрудник (заводи через `createMany` пачками, как в [`personas.list.load.spec.ts`](../../../packages/server/src/modules/personas/personas.list.load.spec.ts)) → `persona.bulkTooLarge` с `count` и `max`;
- несуществующая целевая группа → `persona.referenceNotFound` с `fieldErrors['operation.accessGroupId']`.

e2e (`createE2eApp`):

- без `personas.bulk` → 403; с одним `personas.bulk` → 200;
- невалидное тело → 400 с `fieldErrors`;
- **«предпросмотр ничего не записывает»**: после вызова число строк в `events`, `event_outbox`, `persona_changes` не изменилось, у сотрудников тот же `updatedAt`;
- `sample` не длиннее 20 и отсортирован по ФИО; `today` равен `localDateString(new Date())`.

## Ограничения

- Ничего не записывать: применение — шаг 76.
- Не переводить условия в SQL своим кодом — только через `PersonaFilterService.toWhere`.
- Не учитывать поиск `q` и фильтр списка: отбор задают только условия.
- Не делать скобки и вложенные группы условий: только плоский список с «И»/«ИЛИ» и приоритетом «И».
- Не делать UI — это шаг 77.
- Никаких новых зависимостей.

## Паттерны

- Одна функция превращает фильтр в условие (шаг 63), одна функция считает план (здесь) — для предпросмотра и для применения.
- Чистая логика (группировка, операция, отпечаток) — отдельными функциями с unit-тестами; БД — в интеграционных.
- Запросы к `personas` — только через `PersonasRepository`.

## После

- `bun run test`, `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 75 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Тест «отбор совпадает с фильтром списка» здесь важнее остальных. Если отбор массовой операции и список разойдутся хотя бы на одном крае (сотрудники без должности, вложенные подразделения, граница срока), оператор проверит условие в списке, увидит там 40 человек, а операция заденет 45. Предпросмотр честно покажет 45, но сверять его со списком никто не будет.
