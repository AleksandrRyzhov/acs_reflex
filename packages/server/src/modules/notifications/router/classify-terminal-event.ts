import { describeAccessEvent, isDoorAlarm, PASSAGE_CODES, type NotificationTrigger } from '@reflex/shared';

/** Что классификации нужно от строки терминала. */
export interface ClassifiedRow {
  readonly major: number;
  readonly minor: number;
  readonly personaId: string | null;
  readonly fromTerritoryId: number | null;
  readonly toTerritoryId: number | null;
}

const PASSAGE_KEYS: ReadonlySet<string> = new Set(PASSAGE_CODES.map(({ major, minor }) => `${major}:${minor}`));

/** Код доступа (`PASSAGE_CODES`): терминал узнал человека и открыл замок. */
export function isPassageCode(major: number, minor: number): boolean {
  return PASSAGE_KEYS.has(`${major}:${minor}`);
}

/**
 * Строка терминала → триггеры-кандидаты правил (шаг 164). Чистая функция:
 *
 * | Строка | Кандидаты |
 * |---|---|
 * | код из `PASSAGE_CODES`, есть сотрудник | `passage`; + `arrival` (снаружи внутрь) или `departure` (изнутри наружу) |
 * | категория `denied`, есть сотрудник | `denied` |
 * | категория `denied` или доступ, **нет** сотрудника | `unknownPerson` |
 * | `isDoorAlarm` | `doorAlarm` |
 * | категория `alarm`, не дверь | `deviceTamper` |
 *
 * Остальное — ничего. Приход и уход идут **раньше** прохода: правило с
 * обоими триггерами шлёт одно сообщение, и оно — о более точном.
 */
export function classifyTerminalEvent(row: ClassifiedRow): NotificationTrigger[] {
  const { category } = describeAccessEvent(row.major, row.minor);
  if (isPassageCode(row.major, row.minor)) {
    if (row.personaId === null) return ['unknownPerson'];
    if (row.fromTerritoryId === null && row.toTerritoryId !== null) return ['arrival', 'passage'];
    if (row.fromTerritoryId !== null && row.toTerritoryId === null) return ['departure', 'passage'];
    return ['passage'];
  }
  if (category === 'denied') return row.personaId === null ? ['unknownPerson'] : ['denied'];
  if (isDoorAlarm(row.major, row.minor)) return ['doorAlarm'];
  if (category === 'alarm') return ['deviceTamper'];
  return [];
}
