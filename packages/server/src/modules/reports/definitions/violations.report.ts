import { Injectable } from '@nestjs/common';
import {
  DOOR_ALARM_CODES,
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatReportCount,
  formatZonedDateTime,
  isoWeekday,
  personaFullName,
  type ReportCell,
  type ReportColumn,
  type ReportNote,
  type ReportResult,
  type ReportRow,
  type ReportSection,
} from '@reflex/shared';
import { Prisma } from '../../../../generated/prisma/client';
import { DevicesRepository } from '../../devices/devices.repository';
import { PersonasRepository } from '../../personas/personas.repository';
import { dayJournalLink, localTime, workedText } from '../attendance/attendance-cells';
import { AttendanceLoader } from '../attendance/attendance-loader';
import { zonedDateAndTime } from '../presence/presence-groups';
import { PresenceService } from '../presence/presence.service';
import type { ReportContext, ReportDefinition } from '../report-definition';
import { terminalEventsSql } from '../sql/terminal-events.sql';

const TEXT = REPORT_MESSAGES.violations;
const DAY = REPORT_MESSAGES.attendance;

// Порядок кодов закреплён тестом каталога (access-catalog.spec.ts): взлом, затем «не закрыта вовремя».
const [BREAK_IN, HELD_OPEN] = DOOR_ALARM_CODES as readonly [
  (typeof DOOR_ALARM_CODES)[number],
  (typeof DOOR_ALARM_CODES)[number],
];
const DOOR_ALARM_CODES_SQL = Prisma.join(DOOR_ALARM_CODES.map(({ major, minor }) => Prisma.sql`(${major}, ${minor})`));

const DENIED_COLUMNS: readonly ReportColumn[] = [
  { key: 'who', title: TEXT.columns.who, kind: 'text', weight: 4 },
  { key: 'denied', title: TEXT.columns.denied, kind: 'number', weight: 2 },
  { key: 'doors', title: TEXT.columns.doors, kind: 'text', weight: 4 },
  { key: 'last', title: TEXT.columns.last, kind: 'datetime', weight: 3 },
];

const ALARM_COLUMNS: readonly ReportColumn[] = [
  { key: 'door', title: TEXT.columns.door, kind: 'text', weight: 4 },
  { key: 'breakIn', title: TEXT.columns.breakIn, kind: 'number', weight: 2 },
  { key: 'heldOpen', title: TEXT.columns.heldOpen, kind: 'number', weight: 3 },
  { key: 'last', title: TEXT.columns.lastAlarm, kind: 'datetime', weight: 3 },
];

const DAY_OFF_COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'date', title: TEXT.columns.date, kind: 'date', weight: 3 },
  { key: 'firstIn', title: TEXT.columns.firstIn, kind: 'time', weight: 2 },
  { key: 'lastOut', title: TEXT.columns.lastOut, kind: 'time', weight: 2 },
  { key: 'worked', title: TEXT.columns.worked, kind: 'duration', weight: 2 },
];

const NO_EXIT_COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'days', title: TEXT.columns.days, kind: 'number', weight: 2 },
  { key: 'lastDay', title: TEXT.columns.lastDay, kind: 'date', weight: 3 },
];

const OVER_DAY_COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'zone', title: TEXT.columns.zone, kind: 'text', weight: 2 },
  { key: 'since', title: TEXT.columns.since, kind: 'datetime', weight: 3 },
];

/** Отказы — по «кому» и двери; без сотрудника — по карте, иначе по имени с терминала. */
interface DeniedRow {
  persona_id: string | null;
  card_no: string | null;
  user_name: string | null;
  device_id: string;
  device_name_snapshot: string | null;
  persona_name_snapshot: string | null;
  count: number;
  last_at: Date;
}

interface AlarmRow {
  device_id: string;
  device_name_snapshot: string | null;
  break_in: number;
  held_open: number;
  last_at: Date;
}

/** Строка раздела отказов: один «кто» по всем дверям. */
interface DeniedGroup {
  readonly first: DeniedRow;
  count: number;
  lastAt: Date;
  readonly doors: { deviceId: string; snapshot: string | null; count: number }[];
}

/** Пустой раздел не выводится — вместо него строка в примечаниях (шаг 156). */
type SectionId = keyof typeof TEXT.emptyNotes;

/**
 * «Нарушения» (шаг 156) — пять разделов:
 * 1–2. отказы и тревоги дверей — `terminalEventsSql`, агрегаты в SQL;
 * 3–4. работа в выходные и дни без выхода — расчёт рабочего времени
 *      (`AttendanceLoader`, те же ограничения, что у табеля);
 * 5. «сейчас дольше суток» — снимок `PresenceService.read`, независимо от периода.
 *
 * Область: двери сужают отказы и тревоги; подразделения — отказы (на момент
 * события), расчёт и присутствие (текущее подразделение). Тревога двери
 * человека не знает — подразделения её не сужают.
 */
@Injectable()
export class ViolationsReport implements ReportDefinition<'violations'> {
  readonly type = 'violations' as const;

  constructor(
    private readonly loader: AttendanceLoader,
    private readonly presence: PresenceService,
    private readonly personas: PersonasRepository,
    private readonly devices: DevicesRepository,
  ) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx, timeZone, now } = ctx;

    // Последовательно — у транзакции одно соединение.
    const denied = await tx.$queryRaw<DeniedRow[]>`
      SELECT t.persona_id,
        CASE WHEN t.persona_id IS NULL THEN NULLIF(t.card_no, '') END AS card_no,
        CASE WHEN t.persona_id IS NULL AND NULLIF(t.card_no, '') IS NULL THEN NULLIF(t.device_user_name, '') END AS user_name,
        t.device_id, max(t.device_name_snapshot) AS device_name_snapshot,
        max(t.persona_name_snapshot) AS persona_name_snapshot,
        count(*)::int AS count, max(t.occurred_at) AS last_at
      FROM (${terminalEventsSql(ctx.scope, ['denied'])}) t
      GROUP BY 1, 2, 3, t.device_id`;
    const alarms = await tx.$queryRaw<AlarmRow[]>`
      SELECT t.device_id, max(t.device_name_snapshot) AS device_name_snapshot,
        (count(*) FILTER (WHERE t.major = ${BREAK_IN.major} AND t.minor = ${BREAK_IN.minor}))::int AS break_in,
        (count(*) FILTER (WHERE t.major = ${HELD_OPEN.major} AND t.minor = ${HELD_OPEN.minor}))::int AS held_open,
        max(t.occurred_at) AS last_at
      FROM (${terminalEventsSql(
        { source: ctx.scope.source, from: ctx.scope.from, to: ctx.scope.to, deviceIds: ctx.scope.deviceIds },
        ['door'],
      )}) t
      WHERE (t.major, t.minor) IN (${DOOR_ALARM_CODES_SQL})
      GROUP BY t.device_id`;

    const personaNames = await this.personas.findNamesByIdsIncludingDeleted(
      tx,
      denied.flatMap((row) => row.persona_id ?? []),
    );
    const deviceNames = await this.devices.findNamesByIds(tx, [
      ...denied.map((row) => row.device_id),
      ...alarms.map((row) => row.device_id),
    ]);
    const doorName = (deviceId: string, snapshot: string | null) =>
      deviceNames.get(deviceId) ?? snapshot ?? REPORT_MESSAGES.empty;

    const attendance = await this.loader.load(tx, {
      personaScope: { departmentIds: ctx.scope.departmentIds },
      period: ctx.period,
      now,
      timeZone,
      source: ctx.eventsSource,
    });
    const snapshot = await this.presence.read(tx, { now, departmentIds: ctx.scope.departmentIds });

    // 1. Отказы в доступе — по числу (убывание), затем по последнему.
    const deniedGroups = groupDenied(denied);
    const deniedRows = deniedGroups.map((group): ReportRow => {
      const { first } = group;
      const doors = group.doors
        .sort((a, b) => b.count - a.count || doorName(a.deviceId, a.snapshot).localeCompare(doorName(b.deviceId, b.snapshot), 'ru'))
        .map((door) => doorName(door.deviceId, door.snapshot));
      let who: ReportCell;
      if (first.persona_id) {
        const persona = personaNames.get(first.persona_id);
        const fio = persona ? personaFullName(persona) : (first.persona_name_snapshot ?? REPORT_MESSAGES.empty);
        who = {
          text: persona?.deleted ? REPORT_MESSAGES.deletedPersona(fio) : fio,
          sort: fio,
          ...(persona?.deleted && { tone: 'muted' as const }),
          link: { kind: 'persona', personaId: first.persona_id },
        };
      } else {
        const text = first.card_no
          ? TEXT.unknownCard(first.card_no)
          : first.user_name
            ? TEXT.unknownName(first.user_name)
            : TEXT.unknown;
        who = { text, sort: text };
      }
      const doorsText = TEXT.doors(doors);
      const allDoors = doors.join(', ');
      return {
        kind: 'data',
        cells: {
          who,
          denied: { text: formatReportCount(group.count), sort: group.count },
          // «… и ещё N» — полный список в подсказке.
          doors: { text: doorsText, sort: doors.length, ...(doorsText !== allDoors && { hint: allDoors }) },
          last: { text: formatZonedDateTime(group.lastAt, timeZone), sort: group.lastAt.toISOString() },
        },
      };
    });

    // 2. Тревоги дверей — по числу тревог (убывание).
    const alarmRows = [...alarms]
      .sort(
        (a, b) =>
          b.break_in + b.held_open - (a.break_in + a.held_open) ||
          doorName(a.device_id, a.device_name_snapshot).localeCompare(doorName(b.device_id, b.device_name_snapshot), 'ru'),
      )
      .map((row): ReportRow => {
        const name = doorName(row.device_id, row.device_name_snapshot);
        const count = (value: number): ReportCell => ({
          text: value > 0 ? formatReportCount(value) : '',
          sort: value,
          ...(value > 0 && { tone: 'danger' as const }),
        });
        return {
          kind: 'data',
          cells: {
            door: { text: name, sort: name },
            breakIn: count(row.break_in),
            heldOpen: count(row.held_open),
            last: { text: formatZonedDateTime(row.last_at, timeZone), sort: row.last_at.toISOString() },
          },
        };
      });

    // 3. Работа в выходные и праздники — по дате, затем по ФИО.
    const dayOffDays = attendance
      .flatMap((item) => item.days.map((day, index) => ({ item, day, plan: item.plans[index]! })))
      .filter(({ day }) => day.flags.workedOnDayOff)
      .sort((a, b) => a.day.date.localeCompare(b.day.date) || a.item.persona.name.localeCompare(b.item.persona.name, 'ru'));
    const dayOffRows = dayOffDays.map(({ item, day, plan }): ReportRow => {
      const { persona } = item;
      const time = (iso: string | null): ReportCell =>
        iso ? { text: localTime(iso, day.date, timeZone), sort: iso } : { text: REPORT_MESSAGES.empty, sort: null };
      return {
        kind: 'data',
        cells: {
          persona: { text: persona.name, sort: persona.name, link: { kind: 'persona', personaId: persona.id } },
          date: {
            text: REPORT_MESSAGES.timesheetDays.date(day.date, isoWeekday(day.date)),
            sort: day.date,
            hint: plan.planned.kind === 'holiday' ? DAY.holidayHint : DAY.dayOffHint,
            link: dayJournalLink(persona.id, day.date, timeZone),
          },
          firstIn: time(day.firstIn),
          lastOut: time(day.lastOut),
          worked: {
            text: workedText(day),
            sort: day.workedMinutes ?? -1,
            ...(day.workedMinutes === null && { tone: 'warning' as const, hint: DAY.marks.noExit }),
          },
        },
      };
    });

    // 4. Дни без выхода — по сотрудникам, по числу дней (убывание).
    const noExit = attendance
      .flatMap((item) => {
        const days = item.days.filter((day) => day.flags.noExit);
        return days.length > 0 ? [{ item, days: days.length, last: days[days.length - 1]!.date }] : [];
      })
      .sort((a, b) => b.days - a.days || a.item.persona.name.localeCompare(b.item.persona.name, 'ru'));
    const noExitRows = noExit.map(({ item, days, last }): ReportRow => ({
      kind: 'data',
      cells: {
        persona: { text: item.persona.name, sort: item.persona.name, link: { kind: 'persona', personaId: item.persona.id } },
        department: { text: item.persona.departmentName, sort: item.persona.departmentName },
        days: { text: formatReportCount(days), sort: days, tone: 'warning' },
        lastDay: {
          text: REPORT_MESSAGES.timesheetDays.date(last, isoWeekday(last)),
          sort: last,
          link: dayJournalLink(item.persona.id, last, timeZone),
        },
      },
    }));

    // 5. Сейчас на объекте дольше суток — с самого давнего.
    const zones = new Map(snapshot.zones.map((zone) => [zone.territoryId, zone]));
    const overDayRows = snapshot.people
      .filter((person) => person.overDay)
      .sort((a, b) => a.since.localeCompare(b.since))
      .map((person): ReportRow => {
        const zone = zones.get(person.territoryId);
        const zoneName = zone ? (zone.deleted ? REPORT_MESSAGES.hiddenTerritory(zone.name) : zone.name) : REPORT_MESSAGES.empty;
        return {
          kind: 'data',
          cells: {
            persona: { text: person.name, sort: person.name, link: { kind: 'persona', personaId: person.personaId } },
            department: { text: person.departmentName, sort: person.departmentName },
            zone: { text: zoneName, sort: zoneName },
            since: { text: formatZonedDateTime(new Date(person.since), timeZone), sort: person.since, tone: 'warning' },
          },
        };
      });

    // Лимит строк — на каждый раздел; пустой раздел — строка в примечаниях.
    const { date, time } = zonedDateAndTime(now, timeZone);
    const candidates: { id: SectionId; title: string; columns: readonly ReportColumn[]; rows: ReportRow[] }[] = [
      { id: 'denied', title: TEXT.sections.denied, columns: DENIED_COLUMNS, rows: deniedRows },
      { id: 'doorAlarms', title: TEXT.sections.doorAlarms, columns: ALARM_COLUMNS, rows: alarmRows },
      { id: 'dayOff', title: TEXT.sections.dayOff, columns: DAY_OFF_COLUMNS, rows: dayOffRows },
      { id: 'noExit', title: TEXT.sections.noExit, columns: NO_EXIT_COLUMNS, rows: noExitRows },
      { id: 'overDay', title: TEXT.sections.overDay(date, time), columns: OVER_DAY_COLUMNS, rows: overDayRows },
    ];
    const sections: ReportSection[] = [];
    const notes: ReportNote[] = [];
    let truncated = false;
    for (const candidate of candidates) {
      if (candidate.rows.length === 0) {
        notes.push({ tone: 'info', text: TEXT.emptyNotes[candidate.id] });
        continue;
      }
      if (candidate.rows.length > ctx.rowLimit) truncated = true;
      sections.push({ kind: 'table', ...candidate, rows: candidate.rows.slice(0, ctx.rowLimit) });
    }
    if (noExitRows.length > 0) notes.push({ tone: 'info', text: TEXT.noExitNote });
    if (truncated) notes.push({ tone: 'warning', text: TEXT.truncatedNote(ctx.rowLimit) });

    const deniedTotal = deniedGroups.reduce((sum, group) => sum + group.count, 0);
    const alarmTotal = alarms.reduce((sum, row) => sum + row.break_in + row.held_open, 0);
    const noExitTotal = noExit.reduce((sum, row) => sum + row.days, 0);
    return {
      reportType: 'violations',
      title: REPORT_MESSAGES.types.violations.title,
      subtitle: ctx.subtitle,
      period: { from: ctx.period.from, to: ctx.period.to },
      generatedAt: now.toISOString(),
      orientation: REPORT_CATALOG.violations.orientation,
      kpis: [
        { label: TEXT.kpis.denied, value: formatReportCount(deniedTotal), ...(deniedTotal > 0 && { tone: 'warning' as const }) },
        { label: TEXT.kpis.alarms, value: formatReportCount(alarmTotal), ...(alarmTotal > 0 && { tone: 'danger' as const }) },
        { label: TEXT.kpis.dayOff, value: formatReportCount(dayOffDays.length) },
        { label: TEXT.kpis.noExit, value: formatReportCount(noExitTotal), ...(noExitTotal > 0 && { tone: 'warning' as const }) },
      ],
      sections,
      notes,
      truncated,
      rowCount: sections.reduce((sum, section) => sum + (section.kind === 'table' ? section.rows.length : 0), 0),
    };
  }
}

/** Строки отказов «кто × дверь» → строка на «кого»: по числу отказов (убывание), затем по последнему. */
function groupDenied(rows: readonly DeniedRow[]): DeniedGroup[] {
  const groups = new Map<string, DeniedGroup>();
  for (const row of rows) {
    const key = row.persona_id
      ? `p:${row.persona_id}`
      : row.card_no
        ? `c:${row.card_no}`
        : row.user_name
          ? `n:${row.user_name}`
          : 'unknown';
    let group = groups.get(key);
    if (!group) {
      group = { first: row, count: 0, lastAt: row.last_at, doors: [] };
      groups.set(key, group);
    }
    group.count += row.count;
    if (row.last_at > group.lastAt) group.lastAt = row.last_at;
    group.doors.push({ deviceId: row.device_id, snapshot: row.device_name_snapshot, count: row.count });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime());
}
