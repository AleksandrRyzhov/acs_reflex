import { PERSONA_HISTORY_DATE_FIELDS, type PersonaHistoryField } from '@reflex/shared';
import type { PersonaChange } from '../../../../generated/prisma/client';

/**
 * Поле истории → пара колонок PersonaChange («было», «стало»).
 *
 * Одна таблица и для записи, и для чтения: колонку, забытую с одной стороны,
 * нечем было бы заметить. `satisfies Record<PersonaHistoryField, …>` даёт
 * ошибку компиляции, если в PERSONA_HISTORY_FIELDS появилось поле без колонок.
 */
export const HISTORY_COLUMNS = {
  lastName: ['lastNameBefore', 'lastNameAfter'],
  firstName: ['firstNameBefore', 'firstNameAfter'],
  middleName: ['middleNameBefore', 'middleNameAfter'],
  gender: ['genderBefore', 'genderAfter'],
  personnelNumber: ['personnelNumberBefore', 'personnelNumberAfter'],
  department: ['departmentBefore', 'departmentAfter'],
  position: ['positionBefore', 'positionAfter'],
  accessGroup: ['accessGroupBefore', 'accessGroupAfter'],
  phone: ['phoneBefore', 'phoneAfter'],
  email: ['emailBefore', 'emailAfter'],
  telegram: ['telegramBefore', 'telegramAfter'],
  note: ['noteBefore', 'noteAfter'],
  validFrom: ['validFromBefore', 'validFromAfter'],
  validUntil: ['validUntilBefore', 'validUntilAfter'],
} as const satisfies Record<PersonaHistoryField, readonly [keyof PersonaChange, keyof PersonaChange]>;

const DATE_FIELDS: ReadonlySet<PersonaHistoryField> = new Set(PERSONA_HISTORY_DATE_FIELDS);

/**
 * Колонки дат — @db.Date: пишутся через toDbDate, читаются через fromDbDate.
 * Снаружи этих двух функций Date для даты срока не встречается (docs/PATTERNS.md, «Даты без времени»).
 */
export function isHistoryDateField(field: PersonaHistoryField): boolean {
  return DATE_FIELDS.has(field);
}
