import {
  REPORT_MESSAGES,
  formatZonedDateTime,
  type PresencePerson,
  type PresenceSnapshot,
  type PresenceZone,
  type ReportNote,
} from '@reflex/shared';

/** Раздел отчёта присутствия — зона и люди в ней (по ФИО, как в снимке). */
export interface PresenceZoneGroup {
  readonly zone: PresenceZone;
  readonly people: readonly PresencePerson[];
}

export interface PresenceGroups {
  readonly groups: readonly PresenceZoneGroup[];
  /** Людей больше лимита строк — показаны первые `rowLimit` в порядке разделов. */
  readonly truncated: boolean;
  readonly shown: number;
}

/**
 * Люди снимка по зонам — в порядке зон снимка (по убыванию числа), пустые зоны
 * не выводятся. Лимит строк — на людей, строки-группы не считаются.
 */
export function presenceGroups(snapshot: PresenceSnapshot, rowLimit: number): PresenceGroups {
  const byZone = new Map<number, PresencePerson[]>();
  for (const person of snapshot.people) {
    const people = byZone.get(person.territoryId);
    if (people) people.push(person);
    else byZone.set(person.territoryId, [person]);
  }
  const groups: PresenceZoneGroup[] = [];
  let left = rowLimit;
  for (const zone of snapshot.zones) {
    const people = byZone.get(zone.territoryId);
    if (!people || left === 0) continue;
    groups.push({ zone, people: people.slice(0, left) });
    left -= Math.min(left, people.length);
  }
  const shown = rowLimit - left;
  return { groups, truncated: shown < snapshot.people.length, shown };
}

/** Строка-группа: «Офис — 42 чел.»; скрытая зона — с пометкой. Число — всех в зоне, а не показанных. */
export function zoneGroupTitle(zone: PresenceZone): string {
  return REPORT_MESSAGES.presence.zoneGroup(zone.deleted ? REPORT_MESSAGES.hiddenTerritory(zone.name) : zone.name, zone.count);
}

/** Примечания отчётов присутствия: двери с выходом только по кнопке и обрезка. */
export function presenceNotes(snapshot: PresenceSnapshot, truncated: boolean, rowLimit: number): ReportNote[] {
  const notes: ReportNote[] = [];
  if (snapshot.exitButtonOnlyDoors.length > 0) {
    notes.push({
      tone: 'warning',
      text: REPORT_MESSAGES.presence.exitButtonNote(snapshot.exitButtonOnlyDoors.map((door) => door.name)),
    });
  }
  if (truncated) notes.push({ tone: 'warning', text: REPORT_MESSAGES.presence.truncatedNote(rowLimit) });
  return notes;
}

/** «13.10.2026» и «14:05» в поясе сервера — для подзаголовка. */
export function zonedDateAndTime(instant: Date, timeZone: string): { date: string; time: string } {
  const formatted = formatZonedDateTime(instant, timeZone);
  return { date: formatted.slice(0, 10), time: formatted.slice(11, 16) };
}
