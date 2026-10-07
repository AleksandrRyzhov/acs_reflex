import {
  PERSONA_HISTORY_DATE_FIELDS,
  UI_MESSAGES,
  type PersonaFieldChange,
  type PersonaHistoryField,
} from '@reflex/shared';
import { formatDateOnly } from '../../../lib/format';

const DATE_FIELDS: ReadonlySet<PersonaHistoryField> = new Set(PERSONA_HISTORY_DATE_FIELDS);

/**
 * Вид значения поля в «было → стало» — один на ленту истории (шаг 74)
 * и предпросмотр массового изменения (шаг 77): оператор должен увидеть
 * в предпросмотре ровно то, что потом прочтёт в истории.
 *
 * Даты — разбором строки, не `new Date` (иначе сдвиг на сутки, «Даты без времени» в docs/PATTERNS.md).
 */
export function formatChangeValue(field: PersonaHistoryField, value: string | null): string {
  if (value === null) return UI_MESSAGES.common.emptyValue;
  return DATE_FIELDS.has(field) ? formatDateOnly(value) : value;
}

/** «Общая → Ночная смена»; `onlyAfter` — только новое значение (создание сотрудника). */
export function formatChange(change: PersonaFieldChange, onlyAfter = false): string {
  const after = formatChangeValue(change.field, change.after);
  return onlyAfter ? after : UI_MESSAGES.personaHistory.change(formatChangeValue(change.field, change.before), after);
}
