import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  zonedInstant,
  type ErrorResponse,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_CLOCK, REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const FACE_DENIED = { major: 0x5, minor: 0x4c };
const CARD_UNKNOWN = { major: 0x5, minor: 0x09 };
const DOOR_BREAK_IN = { major: 0x5, minor: 0x1b };
const DOOR_HELD_OPEN = { major: 0x5, minor: 0x1c };
const DOOR_OPENED = { major: 0x5, minor: 0x19 };
const TEXT = REPORT_MESSAGES.violations;

/** Неделя сентября 2025 — с понедельника 01.09 по воскресенье 07.09. */
const PERIOD = { period: 'custom', from: '2025-09-01', to: '2025-09-07' };
/** «Сейчас» отчёта — понедельник после недели: раздел «дольше суток» на этот момент. */
const NOW = zonedInstant('2025-09-08', 12 * 60, TZ);

/** Двери сценария: id и имя-снимок в строке журнала (устройств в БД нет — имя из снимка). */
const DOORS = {
  checkpoint: { id: crypto.randomUUID(), name: 'Проходная' },
  warehouse: { id: crypto.randomUUID(), name: 'Склад' },
  office: { id: crypto.randomUUID(), name: 'Офис' },
  garage: { id: crypto.randomUUID(), name: 'Гараж' },
};

/**
 * «Нарушения» — `GET /reports/violations` (шаг 156): каждый раздел по
 * подготовленным данным; пустой раздел — строка в примечаниях.
 */
describe('Отчёт «Нарушения» — GET /reports/violations (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  let departmentId: string;
  let emptyDepartmentId: string;
  let ivanov: string;
  let petrov: string;
  let serial = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-violations', {
      override: (builder) =>
        builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ).overrideProvider(REPORT_CLOCK).useValue(() => NOW),
    });
    viewer = await e2e.operator(['reports.view']);

    // Пятидневка 09:00–18:00.
    const weekly = await e2e.prisma.workSchedule.create({
      data: {
        name: 'Пятидневка',
        kind: 'weekly',
        lateToleranceMinutes: 5,
        earlyToleranceMinutes: 5,
        calculation: 'firstLast',
        respectHolidays: true,
        days: {
          create: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) =>
            dayIndex <= 5
              ? { dayIndex, isWorking: true, startMinute: 540, durationMinutes: 540, breakMinutes: 60 }
              : { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 },
          ),
        },
      },
    });
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    emptyDepartmentId = (await e2e.prisma.department.create({ data: { name: 'Пустое', parentId: null, depth: 0 } })).id;
    await e2e.prisma.departmentWorkSchedule.create({
      data: { departmentId, validFrom: toDbDate('2025-01-01'), workScheduleId: weekly.id },
    });
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Нарушения', slot: 47 } })).id;
    const persona = async (lastName: string) =>
      (
        await e2e.prisma.persona.create({
          data: {
            lastName,
            firstName: 'Тест',
            middleName: null,
            searchName: `${lastName} тест`.toLowerCase(),
            departmentId,
            accessGroupId: groupId,
          },
        })
      ).id;
    ivanov = await persona('Иванов');
    petrov = await persona('Петров');

    // 1. Отказы: Иванову — 5 на четырёх дверях; неизвестной карте — 2; неизвестному с именем на терминале — 1.
    const denied = (door: (typeof DOORS)[keyof typeof DOORS], minute: number, extra: Partial<EventInput>) =>
      event({ door, at: zonedInstant('2025-09-02', minute, TZ), code: FACE_DENIED, ...extra });
    await denied(DOORS.checkpoint, 8 * 60, { personaId: ivanov });
    await denied(DOORS.checkpoint, 8 * 60 + 1, { personaId: ivanov });
    await denied(DOORS.warehouse, 8 * 60 + 2, { personaId: ivanov });
    await denied(DOORS.office, 8 * 60 + 3, { personaId: ivanov });
    await denied(DOORS.garage, 8 * 60 + 4, { personaId: ivanov });
    await denied(DOORS.checkpoint, 7 * 60, { code: CARD_UNKNOWN, cardNo: '0012345678' });
    await denied(DOORS.warehouse, 7 * 60 + 5, { code: CARD_UNKNOWN, cardNo: '0012345678' });
    await denied(DOORS.checkpoint, 7 * 60 + 10, { deviceUserName: 'Гость' });

    // 2. Тревоги: на Проходной — взлом дважды и «долго открыта»; на Складе — «долго открыта». «Дверь открыта» — не тревога.
    await event({ door: DOORS.checkpoint, at: zonedInstant('2025-09-03', 22 * 60, TZ), code: DOOR_BREAK_IN });
    await event({ door: DOORS.checkpoint, at: zonedInstant('2025-09-04', 22 * 60, TZ), code: DOOR_BREAK_IN });
    await event({ door: DOORS.checkpoint, at: zonedInstant('2025-09-04', 23 * 60, TZ), code: DOOR_HELD_OPEN });
    await event({ door: DOORS.warehouse, at: zonedInstant('2025-09-05', 12 * 60, TZ), code: DOOR_HELD_OPEN });
    await event({ door: DOORS.office, at: zonedInstant('2025-09-05', 12 * 60, TZ), code: DOOR_OPENED });

    // 3. Иванов работал в субботу 06.09 с 10:00 до 14:00.
    await move(ivanov, '2025-09-06', 10 * 60, 'in');
    await move(ivanov, '2025-09-06', 14 * 60, 'out');
    // 4–5. Петров вошёл 02.09 и 04.09 и не вышел; в остальные дни — как надо. С 04.09 он «внутри» — дольше суток.
    await move(petrov, '2025-09-01', 9 * 60, 'in');
    await move(petrov, '2025-09-01', 18 * 60, 'out');
    await move(petrov, '2025-09-02', 9 * 60, 'in');
    await move(petrov, '2025-09-03', 9 * 60, 'in');
    await move(petrov, '2025-09-03', 18 * 60, 'out');
    await move(petrov, '2025-09-04', 9 * 60, 'in');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  interface EventInput {
    door: { id: string; name: string };
    at: Date;
    code: { major: number; minor: number };
    personaId?: string;
    cardNo?: string;
    deviceUserName?: string;
    from?: number | null;
    to?: number | null;
  }

  async function event(input: EventInput): Promise<void> {
    await e2e.get(EventsPartitionService).ensurePartitionsFor([input.at]);
    await e2e.prisma.event.createMany({
      data: [
        {
          occurredAt: input.at,
          deviceId: input.door.id,
          deviceNameSnapshot: input.door.name,
          serialNo: BigInt(++serial),
          major: input.code.major,
          minor: input.code.minor,
          kind: isapiEventKind(input.code.major, input.code.minor),
          receivedAt: input.at,
          personaId: input.personaId ?? null,
          departmentId: input.personaId ? departmentId : null,
          cardNo: input.cardNo ?? null,
          deviceUserName: input.deviceUserName ?? null,
          fromTerritoryId: input.from ?? null,
          toTerritoryId: input.to ?? null,
        },
      ],
    });
  }

  /** Проход снаружи в зону 1 или обратно. */
  const move = (personaId: string, date: string, minute: number, direction: 'in' | 'out') =>
    event({
      door: DOORS.checkpoint,
      at: zonedInstant(date, minute, TZ),
      code: FACE_ACCESS,
      personaId,
      from: direction === 'in' ? null : 1,
      to: direction === 'in' ? 1 : null,
    });

  const report = (query: Record<string, string> = {}, client = viewer) =>
    client.get<ReportResult & ErrorResponse>('/reports/violations', { ...PERIOD, ...query });

  const section = (result: ReportResult, title: string) =>
    (result.sections as ReportTableSection[]).find((item) => item.title === title);

  it('отказы в доступе — по сотруднику, двери «и ещё N», по числу', async () => {
    const res = await report();
    expect(res.status).toBe(200);
    const denied = section(res.body, TEXT.sections.denied)!;
    expect(denied.rows.map((row) => [row.cells.who!.text, row.cells.denied!.text])).toEqual([
      ['Иванов Тест', '5'],
      [TEXT.unknownCard('0012345678'), '2'],
      [TEXT.unknownName('Гость'), '1'],
    ]);
    const first = denied.rows[0]!.cells;
    expect(first.who!.link).toEqual({ kind: 'persona', personaId: ivanov });
    // Двери — по числу отказов, затем по имени; больше трёх — «и ещё N», полный список — в подсказке.
    expect(first.doors!.text).toBe('Проходная, Гараж, Офис и ещё 1');
    expect(first.doors!.hint).toBe('Проходная, Гараж, Офис, Склад');
    expect(first.last!.text).toBe('02.09.2025 08:04:00');
    expect(res.body.kpis.find((kpi) => kpi.label === TEXT.kpis.denied)!.value).toBe('8');
  });

  it('неизвестный — по номеру карты', async () => {
    const denied = section((await report()).body, TEXT.sections.denied)!;
    const unknown = denied.rows[1]!.cells;
    expect(unknown.who).toEqual({ text: 'Неизвестный — карта 0012345678', sort: 'Неизвестный — карта 0012345678' });
    expect(unknown.doors!.text).toBe('Проходная, Склад');
  });

  it('тревоги дверей — по двери: взлом, долго открыта, последняя', async () => {
    const res = await report();
    const alarms = section(res.body, TEXT.sections.doorAlarms)!;
    expect(
      alarms.rows.map((row) => [row.cells.door!.text, row.cells.breakIn!.text, row.cells.heldOpen!.text, row.cells.last!.text]),
    ).toEqual([
      ['Проходная', '2', '1', '04.09.2025 23:00:00'],
      ['Склад', '', '1', '05.09.2025 12:00:00'],
    ]);
    expect(res.body.kpis.find((kpi) => kpi.label === TEXT.kpis.alarms)!.value).toBe('4');
    // Двери сужают тревоги, подразделения — нет: тревога человека не знает.
    const narrowed = await report({ devices: DOORS.warehouse.id, departments: departmentId });
    expect(section(narrowed.body, TEXT.sections.doorAlarms)!.rows.map((row) => row.cells.door!.text)).toEqual(['Склад']);
  });

  it('работа в выходные и праздники — из расчёта', async () => {
    const dayOff = section((await report()).body, TEXT.sections.dayOff)!;
    expect(
      dayOff.rows.map((row) => [
        row.cells.persona!.text,
        row.cells.date!.sort,
        row.cells.firstIn!.text,
        row.cells.lastOut!.text,
        row.cells.worked!.text,
      ]),
    ).toEqual([['Иванов Тест', '2025-09-06', '10:00', '14:00', '4:00']]);
  });

  it('дни без выхода — по сотруднику, с примечанием', async () => {
    const res = await report();
    const noExit = section(res.body, TEXT.sections.noExit)!;
    expect(noExit.rows.map((row) => [row.cells.persona!.text, row.cells.days!.text, row.cells.lastDay!.sort])).toEqual([
      ['Петров Тест', '2', '2025-09-04'],
    ]);
    expect(res.body.notes).toContainEqual({ tone: 'info', text: TEXT.noExitNote });
    expect(res.body.kpis.find((kpi) => kpi.label === TEXT.kpis.noExit)!.value).toBe('2');
  });

  it('сейчас на объекте дольше суток — на момент формирования, независимо от периода', async () => {
    const title = TEXT.sections.overDay('08.09.2025', '12:00');
    const overDay = section((await report()).body, title)!;
    expect(overDay.rows.map((row) => [row.cells.persona!.text, row.cells.since!.text])).toEqual([
      ['Петров Тест', '04.09.2025 09:00:00'],
    ]);
    // Период без единого события — раздел тот же: он о «сейчас».
    const other = await report({ from: '2025-08-01', to: '2025-08-07' });
    expect(section(other.body, title)!.rows).toHaveLength(1);
  });

  it('пустые разделы не выводятся — вместо них примечания', async () => {
    const res = await report({ departments: emptyDepartmentId, devices: crypto.randomUUID() });
    expect(res.status).toBe(200);
    expect(res.body.sections).toEqual([]);
    expect(res.body.notes).toEqual([
      { tone: 'info', text: TEXT.emptyNotes.denied },
      { tone: 'info', text: TEXT.emptyNotes.doorAlarms },
      { tone: 'info', text: TEXT.emptyNotes.dayOff },
      { tone: 'info', text: TEXT.emptyNotes.noExit },
      { tone: 'info', text: TEXT.emptyNotes.overDay },
    ]);
    expect(res.body.kpis.map((kpi) => kpi.value)).toEqual(['0', '0', '0', '0']);
  });

  it('право reports.view, период до 31 дня', async () => {
    expect((await report({}, await e2e.operator(['journal.view']))).status).toBe(403);
    expect((await report({ from: '2025-08-01', to: '2025-09-07' })).status).toBe(400);
  });
});
