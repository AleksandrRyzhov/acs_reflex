import {
  PERSONA_HISTORY_FIELDS,
  UI_MESSAGES,
  type PersonaFieldChange,
  type PersonaGender,
  type PersonaHistoryField,
} from '@reflex/shared';
import type { PersonaLabels } from './persona-labels';
import type { PersonaState } from './persona-state';

/**
 * Поле истории → поле состояния и способ получить подпись.
 * `satisfies Record<PersonaHistoryField, …>` — новое поле в PERSONA_HISTORY_FIELDS
 * без строки здесь не скомпилируется.
 */
const FIELD_SOURCES = {
  lastName: { key: 'lastName' },
  firstName: { key: 'firstName' },
  middleName: { key: 'middleName' },
  gender: { key: 'gender', label: (_labels, value) => UI_MESSAGES.personaForm.genders[value as PersonaGender] },
  personnelNumber: { key: 'personnelNumber' },
  department: { key: 'departmentId', label: (labels, id) => labels.department(id) },
  position: { key: 'positionId', label: (labels, id) => labels.position(id) },
  accessGroup: { key: 'accessGroupId', label: (labels, id) => labels.accessGroup(id) },
  phone: { key: 'phone' },
  email: { key: 'email' },
  telegram: { key: 'telegram' },
  note: { key: 'note' },
  validFrom: { key: 'validFrom' },
  validUntil: { key: 'validUntil' },
} as const satisfies Record<
  PersonaHistoryField,
  { key: keyof PersonaState; label?: (labels: PersonaLabels, id: string) => string }
>;

/**
 * Что изменилось — в порядке PERSONA_HISTORY_FIELDS.
 * before = null — создание: в список попадают все непустые поля (before: null).
 * Сравнение — по значениям и id; в результат идут подписи из labels.
 *
 * Единственное место, где решается «изменилось ли»: пустой список — ничего не изменилось.
 * Ссылки сравниваются по id, а не по подписи: у двух подразделений путь может
 * совпасть (« / » в имени), и перевод между ними иначе посчитался бы «без изменений».
 */
export function diffPersona(
  before: PersonaState | null,
  after: PersonaState,
  labels: PersonaLabels,
): PersonaFieldChange[] {
  const changes: PersonaFieldChange[] = [];

  for (const field of PERSONA_HISTORY_FIELDS) {
    const source: { key: keyof PersonaState; label?: (labels: PersonaLabels, id: string) => string } =
      FIELD_SOURCES[field];
    const beforeValue = before === null ? null : before[source.key];
    const afterValue = after[source.key];
    if (beforeValue === afterValue) continue;

    const label = (value: string | null): string | null =>
      value === null || !source.label ? value : source.label(labels, value);
    changes.push({ field, before: label(beforeValue), after: label(afterValue) });
  }

  return changes;
}
