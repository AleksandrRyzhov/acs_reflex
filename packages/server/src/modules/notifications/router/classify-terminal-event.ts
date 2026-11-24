import {
  DOOR_ALARM_KINDS,
  EVENT_KINDS,
  PASSAGE_EVENT_KINDS,
  type EventKind,
  type NotificationTrigger,
} from '@reflex/shared';

/** Что классификации нужно от строки терминала. */
export interface ClassifiedRow {
  readonly kind: EventKind;
  readonly personaId: string | null;
  readonly fromTerritoryId: number | null;
  readonly toTerritoryId: number | null;
}

const PASSAGE_KINDS: ReadonlySet<EventKind> = new Set(PASSAGE_EVENT_KINDS);
const DOOR_ALARMS: ReadonlySet<EventKind> = new Set(DOOR_ALARM_KINDS);

/** Вид доступа (`PASSAGE_EVENT_KINDS`): терминал узнал человека и открыл замок. */
export function isPassageKind(kind: EventKind): boolean {
  return PASSAGE_KINDS.has(kind);
}

/**
 * Строка терминала → триггеры-кандидаты правил (шаг 164). Чистая функция:
 *
 * | Строка | Кандидаты |
 * |---|---|
 * | вид из `PASSAGE_EVENT_KINDS`, есть сотрудник | `passage`; + `arrival` (снаружи внутрь) или `departure` (изнутри наружу) |
 * | категория `denied`, есть сотрудник | `denied` |
 * | категория `denied` или доступ, **нет** сотрудника | `unknownPerson` |
 * | `DOOR_ALARM_KINDS` | `doorAlarm` |
 * | категория `alarm` важности `alarm`, не дверь | `deviceTamper` |
 *
 * Остальное — ничего. Тревога важности ниже `alarm` — восстановление датчика,
 * превышение попыток, неизвестный код — не повод для 🛠 (T050). Приход и уход
 * идут **раньше** прохода: правило с обоими триггерами шлёт одно сообщение, и
 * оно — о более точном.
 */
export function classifyTerminalEvent(row: ClassifiedRow): NotificationTrigger[] {
  const { category, severity } = EVENT_KINDS[row.kind];
  if (isPassageKind(row.kind)) {
    if (row.personaId === null) return ['unknownPerson'];
    if (row.fromTerritoryId === null && row.toTerritoryId !== null) return ['arrival', 'passage'];
    if (row.fromTerritoryId !== null && row.toTerritoryId === null) return ['departure', 'passage'];
    return ['passage'];
  }
  if (category === 'denied') return row.personaId === null ? ['unknownPerson'] : ['denied'];
  if (DOOR_ALARMS.has(row.kind)) return ['doorAlarm'];
  if (category === 'alarm' && severity === 'alarm') return ['deviceTamper'];
  return [];
}
