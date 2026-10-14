/**
 * Отсутствия сотрудников (шаг 149, ADR-0031, п. 5): уважительная причина не
 * выходить на работу — иначе в табеле отпуск выглядит прогулом. Названия и
 * обозначения для табеля — `WORK_TIME_MESSAGES.absenceKinds`.
 */

export const ABSENCE_KINDS = ['vacation', 'sick', 'businessTrip', 'dayOff', 'other'] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];

/** Длительность одного отсутствия и период списка — не больше года (високосного). */
export const ABSENCE_MAX_DAYS = 366;

export const ABSENCE_NOTE_MAX_LENGTH = 500;
