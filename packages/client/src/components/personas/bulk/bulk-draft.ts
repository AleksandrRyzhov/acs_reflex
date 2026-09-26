import {
  NO_POSITION,
  UI_MESSAGES,
  VALIDITY_STATUSES,
  bulkPreviewRequestSchema,
  departmentPathNames,
  groupBulkConditions,
  type BulkCondition,
  type BulkConditionText,
  type BulkOperation,
  type BulkOperationSummary,
  type BulkPreviewDto,
  type PersonaReference,
} from '@reflex/shared';

const T = UI_MESSAGES.personaBulk;

export type ConditionField = BulkCondition['field'];

/**
 * Строка условия на странице. Одна форма на все параметры: `values` — id
 * групп, подразделений, должностей или статусы срока, смотря по `field`.
 * `key` — из счётчика, не индекс: иначе при удалении строки из середины
 * React перепутал бы значения соседних полей.
 */
export interface ConditionRow {
  key: number;
  join: 'and' | 'or';
  negate: boolean;
  field: ConditionField;
  values: string[];
  /** Только для подразделения; по умолчанию включено, как в панели фильтров. */
  withDescendants: boolean;
}

export type DateMode = 'keep' | 'set' | 'clear';

export interface DateDraft {
  mode: DateMode;
  /** 'ГГГГ-ММ-ДД' из поля даты; пустая строка — ещё не выбрана. */
  date: string;
}

export type OperationKind = BulkOperation['kind'];

/** Черновик операции: параметры всех видов сразу, чтобы смена вида не стирала уже выбранное. */
export interface OperationDraft {
  kind: OperationKind;
  accessGroupId: string | null;
  departmentId: string | null;
  /** NO_POSITION — «Без должности» (уйдёт как positionId: null); null — ещё не выбрана. */
  positionId: string | null;
  validFrom: DateDraft;
  validUntil: DateDraft;
}

export function newConditionRow(key: number): ConditionRow {
  return { key, join: 'and', negate: false, field: 'accessGroup', values: [], withDescendants: true };
}

export const INITIAL_OPERATION: OperationDraft = {
  kind: 'accessGroup',
  accessGroupId: null,
  departmentId: null,
  positionId: null,
  validFrom: { mode: 'keep', date: '' },
  validUntil: { mode: 'keep', date: '' },
};

export type BuiltRequest = { ok: true; request: BulkPreviewDto } | { ok: false; hint: string };

/**
 * Состояние страницы → запрос предпросмотра, проверенный той же схемой,
 * что и на сервере.
 *
 * Незаполненные места (пустое условие, не выбрана цель, нет даты) ловятся
 * до схемы своими подсказками: для них схема отвечает общими текстами
 * вроде «Слишком маленькое значение: ожидалось, что array будет иметь
 * >=1 элемент» или «Некорректный идентификатор», а это ровно то, что
 * оператор видит, пока собирает фразу. Всё остальное (срок «не менять»
 * с обеих сторон, начало позже окончания) — текстом схемы.
 */
export function buildPreviewRequest(rows: readonly ConditionRow[], operation: OperationDraft): BuiltRequest {
  if (rows.some((row) => row.values.length === 0)) return { ok: false, hint: T.conditionValuesMissing };

  const gap = operationGap(operation);
  if (gap) return { ok: false, hint: gap };

  const parsed = bulkPreviewRequestSchema.safeParse({
    conditions: rows.map(toCondition),
    operation: toOperation(operation),
  });
  if (parsed.success) return { ok: true, request: parsed.data };
  return { ok: false, hint: parsed.error.issues[0]?.message ?? T.operationTargetMissing };
}

function operationGap(operation: OperationDraft): string | null {
  switch (operation.kind) {
    case 'accessGroup':
      return operation.accessGroupId === null ? T.operationTargetMissing : null;
    case 'department':
      return operation.departmentId === null ? T.operationTargetMissing : null;
    case 'position':
      return operation.positionId === null ? T.operationTargetMissing : null;
    case 'validity':
      return [operation.validFrom, operation.validUntil].some((d) => d.mode === 'set' && d.date === '')
        ? T.dateMissing
        : null;
    case 'delete':
      return null;
  }
}

function toCondition(row: ConditionRow, index: number): BulkCondition {
  // У первой строки связка ни на что не влияет, но схема требует 'and'.
  const base = { join: index === 0 ? 'and' : row.join, negate: row.negate } as const;
  switch (row.field) {
    case 'accessGroup':
      return { ...base, field: 'accessGroup', ids: row.values };
    case 'department':
      return { ...base, field: 'department', ids: row.values, withDescendants: row.withDescendants };
    case 'position':
      return { ...base, field: 'position', ids: row.values };
    case 'validity':
      // Порядок статусов — как в VALIDITY_STATUSES, а не в порядке выбора:
      // одинаковая фраза даёт одинаковый запрос (от этого зависит «предпросмотр устарел»).
      return { ...base, field: 'validity', statuses: VALIDITY_STATUSES.filter((s) => row.values.includes(s)) };
  }
}

function toOperation(operation: OperationDraft): unknown {
  switch (operation.kind) {
    case 'accessGroup':
      return { kind: 'accessGroup', accessGroupId: operation.accessGroupId };
    case 'department':
      return { kind: 'department', departmentId: operation.departmentId };
    case 'position':
      return { kind: 'position', positionId: operation.positionId === NO_POSITION ? null : operation.positionId };
    case 'validity':
      return { kind: 'validity', validFrom: toDateChange(operation.validFrom), validUntil: toDateChange(operation.validUntil) };
    case 'delete':
      return { kind: 'delete' };
  }
}

function toDateChange(draft: DateDraft) {
  return draft.mode === 'set' ? { mode: 'set', date: draft.date } : { mode: draft.mode };
}

/**
 * Условия для расшифровки — сгруппированные той же `groupBulkConditions`,
 * что и на сервере: скобки на экране стоят там, где их поставит сервер.
 * null — пока не у всех строк выбраны значения: «группа доступа — » без
 * значений только запутает.
 */
export function explainConditions(
  rows: readonly ConditionRow[],
  reference: PersonaReference | undefined,
): BulkConditionText[][] | null {
  if (!reference || rows.some((row) => row.values.length === 0)) return null;

  const names = {
    accessGroup: new Map(reference.accessGroups.map((item) => [item.id, item.name])),
    department: new Map(reference.departments.map((item) => [item.id, item.name])),
    position: new Map(reference.positions.map((item) => [item.id, item.name])),
  };
  const nameOf = (map: Map<string, string>, id: string) => map.get(id) ?? UI_MESSAGES.personaFilters.unknownItem;

  return groupBulkConditions(rows.map(toCondition)).map((group) =>
    group.map((condition): BulkConditionText => {
      switch (condition.field) {
        case 'accessGroup':
          return { field: 'accessGroup', negate: condition.negate, names: condition.ids.map((id) => nameOf(names.accessGroup, id)) };
        case 'department':
          return {
            field: 'department',
            negate: condition.negate,
            names: condition.ids.map((id) => nameOf(names.department, id)),
            withDescendants: condition.withDescendants,
          };
        case 'position':
          return {
            field: 'position',
            negate: condition.negate,
            withoutPosition: condition.ids.includes(NO_POSITION),
            names: condition.ids.filter((id) => id !== NO_POSITION).map((id) => nameOf(names.position, id)),
          };
        case 'validity':
          return { field: 'validity', negate: condition.negate, names: [], statuses: condition.statuses };
      }
    }),
  );
}

/**
 * Операция словами для подтверждения — по сохранённому запросу, с именами
 * из справочника. Подразделение — путём, как его пишет сервер в журнал.
 */
export function summarizeOperation(operation: BulkOperation, reference: PersonaReference | undefined): BulkOperationSummary | null {
  const unknown = UI_MESSAGES.personaFilters.unknownItem;
  switch (operation.kind) {
    case 'accessGroup':
      return {
        kind: 'accessGroup',
        name: reference?.accessGroups.find((item) => item.id === operation.accessGroupId)?.name ?? unknown,
      };
    case 'department':
      return {
        kind: 'department',
        path: reference ? departmentPathNames(reference.departments, operation.departmentId).join(' / ') || unknown : unknown,
      };
    case 'position':
      return {
        kind: 'position',
        name:
          operation.positionId === null
            ? null
            : (reference?.positions.find((item) => item.id === operation.positionId)?.name ?? unknown),
      };
    case 'validity':
      return { kind: 'validity' };
    case 'delete':
      return null;
  }
}
