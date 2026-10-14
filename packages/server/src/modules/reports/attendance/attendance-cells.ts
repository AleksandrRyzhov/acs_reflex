import {
  REPORT_MESSAGES,
  dateOnlyToDots,
  formatHoursMinutes,
  formatReportCount,
  formatTimeOfDay,
  isoWeekday,
  zonedDateString,
  zonedDayStart,
  zonedMinuteOfDay,
  addDays,
  type AttendanceDay,
  type HolidayKind,
  type ReportCell,
  type ReportLink,
  type ReportNote,
  type ReportTone,
} from '@reflex/shared';
import type { PersonaAttendance } from './attendance-loader';

const TEXT = REPORT_MESSAGES.attendance;

/** Запись производственного календаря на дату периода. */
export interface CalendarDay {
  readonly kind: HolidayKind;
  readonly name: string;
}

/**
 * Выходной или праздник **по производственному календарю** — серый заголовок
 * дня сетки: суббота и воскресенье, кроме рабочих переносов, и нерабочие
 * праздники. Не по графику сотрудника: у сетки один заголовок на всех.
 */
export function isCalendarDayOff(date: string, calendar: CalendarDay | undefined): boolean {
  if (calendar?.kind === 'holiday') return true;
  if (calendar?.kind === 'workday') return false;
  return isoWeekday(date) >= 5;
}

/** «09:07»; момент на другой день, чем день табеля (ночная смена), — «08:10 (15.10)». */
export function localTime(iso: string, date: string, timeZone: string): string {
  const instant = new Date(iso);
  const time = formatTimeOfDay(zonedMinuteOfDay(instant, timeZone));
  const actualDate = zonedDateString(instant, timeZone);
  return actualDate === date ? time : TEXT.timeOnDate(time, dateOnlyToDots(actualDate).slice(0, 5));
}

/** Журнал сотрудника за местные сутки дня. */
export function dayJournalLink(personaId: string, date: string, timeZone: string): ReportLink {
  return {
    kind: 'journal',
    personaId,
    from: zonedDayStart(date, timeZone).toISOString(),
    to: zonedDayStart(addDays(date, 1), timeZone).toISOString(),
  };
}

/** Тон отработанного дня: опоздание, ранний уход или неизвестное время — `warning`. */
export function workedTone(day: AttendanceDay): ReportTone {
  if (day.flags.insideNow) return 'default';
  return day.workedMinutes === null || day.lateMinutes > 0 || day.earlyLeaveMinutes > 0 ? 'warning' : 'default';
}

/** Отработано: «8:10»; неизвестно — «?». */
export function workedText(day: AttendanceDay): string {
  return day.workedMinutes === null ? TEXT.unknownWorked : formatHoursMinutes(day.workedMinutes);
}

/** «пришёл 09:07 (опоздание 7 мин), ушёл 18:02» / «…, нет выхода» / «…, сейчас на объекте». */
export function timesHint(day: AttendanceDay, timeZone: string): string {
  const parts: string[] = [];
  if (day.firstIn) parts.push(TEXT.arrived(localTime(day.firstIn, day.date, timeZone), day.lateMinutes));
  if (day.lastOut) parts.push(TEXT.left(localTime(day.lastOut, day.date, timeZone), day.earlyLeaveMinutes));
  if (day.flags.insideNow) parts.push(TEXT.insideNow);
  if (day.flags.noExit) parts.push(TEXT.marks.noExit);
  return TEXT.joinMarks(parts);
}

/**
 * Ячейка дня сетки (шаг 154): часы, «НН», буква отсутствия, «В» или пусто —
 * с тоном и подсказкой. Ссылка — журнал сотрудника за этот день, если в
 * ячейке что-то есть.
 */
export function gridDayCell(
  attendance: PersonaAttendance,
  index: number,
  calendar: ReadonlyMap<string, CalendarDay>,
  timeZone: string,
): ReportCell {
  const day = attendance.days[index]!;
  const link = dayJournalLink(attendance.persona.id, day.date, timeZone);

  switch (day.status) {
    case 'worked': {
      const hint = day.flags.workedOnDayOff ? TEXT.joinMarks([TEXT.marks.workedOnDayOff, timesHint(day, timeZone)]) : timesHint(day, timeZone);
      return { text: workedText(day), sort: day.workedMinutes ?? -1, tone: workedTone(day), hint, link };
    }
    case 'absent':
      return { text: TEXT.absentCode, sort: -2, tone: 'danger', hint: TEXT.absentHint, link };
    case 'absence': {
      const absence = attendance.absences.find((item) => item.dateFrom <= day.date && day.date <= item.dateTo);
      const kind = day.absenceKind!;
      const hints = [absence ? TEXT.absenceHint(kind, absence.dateFrom, absence.dateTo) : TEXT.marks.absence(kind)];
      if (day.flags.workedDuringAbsence) hints.push(timesHint(day, timeZone));
      return { text: TEXT.absenceCode(kind), sort: -3, tone: 'muted', hint: TEXT.joinMarks(hints), link };
    }
    case 'dayOff':
      return { text: TEXT.dayOffCode, sort: -4, tone: 'muted', hint: TEXT.dayOffHint };
    case 'holiday':
      return { text: TEXT.dayOffCode, sort: -4, tone: 'muted', hint: calendar.get(day.date)?.name ?? TEXT.holidayHint };
    case 'noSchedule':
      return { text: '', sort: null, tone: 'muted', hint: TEXT.noScheduleHint };
    case 'pending':
    case 'future':
      return { text: '', sort: null };
  }
}

/** Отметки дня через запятую — колонка «Отметки» табеля по дням. */
export function dayMarks(day: AttendanceDay): string[] {
  const marks: string[] = [];
  if (day.status === 'absent') marks.push(TEXT.marks.absent);
  if (day.status === 'absence' && day.absenceKind) {
    marks.push(day.flags.workedDuringAbsence ? TEXT.marks.duringAbsence(day.absenceKind) : TEXT.marks.absence(day.absenceKind));
  }
  if (day.flags.insideNow) marks.push(TEXT.insideNow);
  if (day.flags.noExit) marks.push(TEXT.marks.noExit);
  if (day.flags.noEntry) marks.push(TEXT.marks.noEntry);
  if (day.flags.workedOnDayOff) marks.push(TEXT.marks.workedOnDayOff);
  if (day.flags.anomalies > 0) marks.push(TEXT.marks.anomalies(day.flags.anomalies));
  return marks;
}

/** Сколько сотрудников хотя бы в один день периода без графика. */
export function countWithoutSchedule(attendance: readonly PersonaAttendance[]): number {
  return attendance.filter((item) => item.plans.some((plan) => plan.planned.kind === 'noSchedule')).length;
}

/** Примечания обоих табелей: без графика и двери с выходом только по кнопке. */
export function attendanceNotes(attendance: readonly PersonaAttendance[], exitButtonOnlyDoors: readonly string[]): ReportNote[] {
  const notes: ReportNote[] = [];
  const withoutSchedule = countWithoutSchedule(attendance);
  if (withoutSchedule > 0) notes.push({ tone: 'warning', text: TEXT.noScheduleNote(withoutSchedule) });
  if (exitButtonOnlyDoors.length > 0) notes.push({ tone: 'warning', text: TEXT.exitButtonNote(exitButtonOnlyDoors) });
  return notes;
}

/** Показатели обоих табелей: сотрудников, отработано часов, опозданий, прогулов. */
export function attendanceKpis(attendance: readonly PersonaAttendance[]) {
  const sum = (pick: (item: PersonaAttendance) => number) => attendance.reduce((total, item) => total + pick(item), 0);
  const absent = sum((item) => item.summary.absentDays);
  const late = sum((item) => item.summary.lateCount);
  return [
    { label: TEXT.kpis.personas, value: formatReportCount(attendance.length) },
    { label: TEXT.kpis.hours, value: formatHoursMinutes(sum((item) => item.summary.workedMinutes)) },
    { label: TEXT.kpis.late, value: formatReportCount(late), ...(late > 0 && { tone: 'warning' as const }) },
    { label: TEXT.kpis.absent, value: formatReportCount(absent), ...(absent > 0 && { tone: 'danger' as const }) },
  ];
}

/** Сотрудники по подразделению (по имени), внутри — по ФИО. */
export function byDepartment(attendance: readonly PersonaAttendance[]): PersonaAttendance[][] {
  const groups = new Map<string, PersonaAttendance[]>();
  for (const item of attendance) {
    const group = groups.get(item.persona.departmentId);
    if (group) group.push(item);
    else groups.set(item.persona.departmentId, [item]);
  }
  const compare = (a: string, b: string) => a.localeCompare(b, 'ru');
  return [...groups.values()]
    .sort((a, b) => compare(a[0]!.persona.departmentName, b[0]!.persona.departmentName))
    .map((group) => group.sort((a, b) => compare(a.persona.name, b.persona.name)));
}
