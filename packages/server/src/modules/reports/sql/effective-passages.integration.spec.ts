import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Prisma, PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { eventsSourceSql } from '../../events/events-source.sql';
import { effectivePassagesSql, type PassageScope } from './effective-passages.sql';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

interface PassageRow {
  occurred_at: Date;
  id: bigint;
  device_id: string;
  serial_no: bigint;
  persona_id: string;
  department_id: string | null;
  from_territory_id: number | null;
  to_territory_id: number | null;
  kind: string;
  outcome: string | null;
}

// «Нажата кнопка выхода» — код, как его пишет терминал (вид — button.exitPressed).
const EXIT_BUTTON_PRESSED_CODE = { major: 0x5, minor: 0x17 } as const;

const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const FACE_DENIED = { major: 0x5, minor: 0x4c };
const DOOR_BREAK_IN = { major: 0x5, minor: 0x1b };

/**
 * `effectivePassagesSql` — единственное «проход состоялся» (ADR-0029, п. 3):
 * строка терминала с сотрудником, код категории `passage`, итог датчика не `abandoned`.
 * У журнала и итогов нет FK — сотрудники, подразделения, зоны и двери здесь просто id.
 */
describe('effectivePassagesSql — состоявшиеся проходы', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  // Внутри текущего месяца и вперёд: партиции текущего и двух следующих месяцев есть в схеме.
  const base = new Date(Math.floor(Date.now() / 1000) * 1000);
  const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);
  let serialNo = 0n;

  beforeAll(async () => {
    database = await createIsolatedPrisma('effective-passages');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database.close();
  });

  interface TerminalRow {
    deviceId: string;
    occurredAt: Date;
    code?: { major: number; minor: number };
    personaId?: string | null;
    departmentId?: string | null;
    fromTerritoryId?: number | null;
    toTerritoryId?: number | null;
  }

  /** Строка терминала; возвращает ключ строки для итога датчика. */
  async function terminal(row: TerminalRow): Promise<{ occurredAt: Date; deviceId: string; serialNo: bigint }> {
    const code = row.code ?? FACE_ACCESS;
    const data: Prisma.EventCreateManyInput = {
      occurredAt: row.occurredAt,
      deviceId: row.deviceId,
      deviceNameSnapshot: 'Проходная',
      serialNo: ++serialNo,
      major: code.major,
      minor: code.minor,
      kind: isapiEventKind(code.major, code.minor),
      receivedAt: row.occurredAt,
      personaId: row.personaId === undefined ? crypto.randomUUID() : row.personaId,
      departmentId: row.departmentId ?? null,
      fromTerritoryId: row.fromTerritoryId ?? null,
      toTerritoryId: row.toTerritoryId ?? null,
    };
    await prisma.event.createMany({ data: [data] });
    return { occurredAt: row.occurredAt, deviceId: row.deviceId, serialNo };
  }

  async function passages(scope: Partial<PassageScope>): Promise<PassageRow[]> {
    return prisma.$queryRaw<PassageRow[]>`SELECT * FROM (${effectivePassagesSql({
      source: eventsSourceSql(false),
      from: at(-60),
      to: at(24 * 60),
      ...scope,
    })}) p ORDER BY p.occurred_at, p.id`;
  }

  const personasOf = (rows: PassageRow[]) => rows.map((row) => row.persona_id).sort();

  it('доступ без итога засчитывается', async () => {
    const door = crypto.randomUUID();
    const persona = crypto.randomUUID();
    await terminal({ deviceId: door, occurredAt: at(1), personaId: persona });

    const rows = await passages({ deviceIds: [door] });
    expect(rows.map((row) => [row.persona_id, row.outcome])).toEqual([[persona, null]]);
  });

  it('доступ с итогом confirmed засчитывается, outcome = confirmed', async () => {
    const door = crypto.randomUUID();
    const key = await terminal({ deviceId: door, occurredAt: at(2) });
    await prisma.passageOutcome.create({
      data: { ...key, outcome: 'confirmed', doorOccurredAt: at(2), doorSerialNo: key.serialNo + 1000n },
    });

    const rows = await passages({ deviceIds: [door] });
    expect(rows.map((row) => row.outcome)).toEqual(['confirmed']);
  });

  it('доступ с итогом abandoned не засчитывается', async () => {
    const door = crypto.randomUUID();
    const key = await terminal({ deviceId: door, occurredAt: at(3) });
    await prisma.passageOutcome.create({ data: { ...key, outcome: 'abandoned' } });

    expect(await passages({ deviceIds: [door] })).toEqual([]);
  });

  it('отказ, кнопка выхода, тревога двери — не проходы', async () => {
    const door = crypto.randomUUID();
    await terminal({ deviceId: door, occurredAt: at(4), code: FACE_DENIED });
    await terminal({ deviceId: door, occurredAt: at(4), code: EXIT_BUTTON_PRESSED_CODE, personaId: null });
    await terminal({ deviceId: door, occurredAt: at(4), code: DOOR_BREAK_IN, personaId: null });
    // Даже с сотрудником тревога и кнопка — не проход: решает код, а не наличие человека.
    await terminal({ deviceId: door, occurredAt: at(4), code: DOOR_BREAK_IN });

    expect(await passages({ deviceIds: [door] })).toEqual([]);
  });

  it('доступ без сотрудника (неизвестное лицо) — не проход', async () => {
    const door = crypto.randomUUID();
    await terminal({ deviceId: door, occurredAt: at(5), personaId: null });

    expect(await passages({ deviceIds: [door] })).toEqual([]);
  });

  it('записи аудита не попадают', async () => {
    const persona = crypto.randomUUID();
    await prisma.event.create({
      data: { type: 'persona.updated', summary: 'Изменён сотрудник', occurredAt: at(6), personaId: persona },
    });

    expect(await passages({ personaIds: [persona] })).toEqual([]);
  });

  it('границы периода: from включительно, to исключительно', async () => {
    const door = crypto.randomUUID();
    const [before, first, last, after] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await terminal({ deviceId: door, occurredAt: new Date(at(10).getTime() - 1), personaId: before });
    await terminal({ deviceId: door, occurredAt: at(10), personaId: first });
    await terminal({ deviceId: door, occurredAt: new Date(at(20).getTime() - 1), personaId: last });
    await terminal({ deviceId: door, occurredAt: at(20), personaId: after });

    const rows = await passages({ from: at(10), to: at(20), deviceIds: [door] });
    expect(rows.map((row) => row.persona_id)).toEqual([first, last]);
  });

  it('сужение по сотруднику, подразделению, двери', async () => {
    const [door, otherDoor] = [crypto.randomUUID(), crypto.randomUUID()];
    const [ivanov, petrov] = [crypto.randomUUID(), crypto.randomUUID()];
    const [sales, engineering] = [crypto.randomUUID(), crypto.randomUUID()];
    await terminal({ deviceId: door, occurredAt: at(30), personaId: ivanov, departmentId: sales });
    await terminal({ deviceId: otherDoor, occurredAt: at(31), personaId: petrov, departmentId: engineering });
    // Иванов перешёл в ИТ: подразделение — на момент прохода, а не текущее.
    await terminal({ deviceId: otherDoor, occurredAt: at(32), personaId: ivanov, departmentId: engineering });

    expect((await passages({ personaIds: [ivanov] })).map((row) => row.department_id)).toEqual([sales, engineering]);
    expect(personasOf(await passages({ departmentIds: [sales] }))).toEqual([ivanov]);
    expect(personasOf(await passages({ departmentIds: [engineering] }))).toEqual([ivanov, petrov].sort());
    expect(personasOf(await passages({ deviceIds: [door] }))).toEqual([ivanov]);
    expect(personasOf(await passages({ deviceIds: [otherDoor], personaIds: [petrov] }))).toEqual([petrov]);
  });

  it('сужение по зоне — и откуда, и куда', async () => {
    const door = crypto.randomUUID();
    const [office, warehouse, lab] = [900_001, 900_002, 900_003];
    const [entering, leaving, elsewhere, noDirection] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];
    await terminal({ deviceId: door, occurredAt: at(40), personaId: entering, fromTerritoryId: null, toTerritoryId: office });
    await terminal({ deviceId: door, occurredAt: at(41), personaId: leaving, fromTerritoryId: office, toTerritoryId: warehouse });
    await terminal({ deviceId: door, occurredAt: at(42), personaId: elsewhere, fromTerritoryId: warehouse, toTerritoryId: lab });
    await terminal({ deviceId: door, occurredAt: at(43), personaId: noDirection });

    expect(personasOf(await passages({ territoryIds: [office] }))).toEqual([entering, leaving].sort());
    expect(personasOf(await passages({ territoryIds: [lab] }))).toEqual([elsewhere]);
    expect(personasOf(await passages({ deviceIds: [door], territoryIds: [office, lab] }))).toEqual(
      [entering, leaving, elsewhere].sort(),
    );
  });

  it('пустой список в области — пустой результат, undefined — без ограничения', async () => {
    const door = crypto.randomUUID();
    const persona = crypto.randomUUID();
    await terminal({ deviceId: door, occurredAt: at(50), personaId: persona, departmentId: crypto.randomUUID(), toTerritoryId: 900_010 });

    expect(personasOf(await passages({ deviceIds: [door], personaIds: undefined, departmentIds: undefined }))).toEqual([persona]);
    expect(await passages({ deviceIds: [door], personaIds: [] })).toEqual([]);
    expect(await passages({ deviceIds: [door], departmentIds: [] })).toEqual([]);
    expect(await passages({ deviceIds: [door], territoryIds: [] })).toEqual([]);
    expect(await passages({ deviceIds: [], personaIds: [persona] })).toEqual([]);
    // Без области — все проходы периода, и этот среди них.
    expect((await passages({})).some((row) => row.persona_id === persona)).toBe(true);
  });
});
