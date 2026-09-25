import type { BulkUpdateOperation } from '@reflex/shared';
import type { PersonaState } from '../history/persona-state';

type DateChange = Extract<BulkUpdateOperation, { kind: 'validity' }>['validFrom'];

/** Каким станет сотрудник после операции. Удаление сюда не приходит. */
export function applyBulkOperation(state: PersonaState, operation: BulkUpdateOperation): PersonaState {
  switch (operation.kind) {
    case 'accessGroup':
      return { ...state, accessGroupId: operation.accessGroupId };
    case 'department':
      return { ...state, departmentId: operation.departmentId };
    case 'position':
      return { ...state, positionId: operation.positionId };
    case 'validity':
      return {
        ...state,
        validFrom: applyDateChange(state.validFrom, operation.validFrom),
        validUntil: applyDateChange(state.validUntil, operation.validUntil),
      };
  }
}

function applyDateChange(current: string | null, change: DateChange): string | null {
  switch (change.mode) {
    case 'keep':
      return current;
    case 'set':
      return change.date;
    case 'clear':
      return null;
  }
}
