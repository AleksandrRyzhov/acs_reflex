import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Prisma, PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { eventsSourceSql } from '../../events/events-source.sql';
import type { PassageScope } from './effective-passages.sql';
import { terminalEventsSql, type TerminalEventCategory } from './terminal-events.sql';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

interface EventRow {
  occurred_at: Date;
  device_id: string;
  persona_id: string | null;
  kind: string;
  card_no: string | null;
  device_user_name: string | null;
}

// «Нажата кнопка выхода» — код, как его пишет терминал (вид — button.exitPressed).
const EXIT_BUTTON_PRESSED_CODE = { major: 0x5, minor: 0x17 } as const;

const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const FACE_DENIED = { major: 0x5, minor: 0x4c };
const CARD_UNKNOWN = { major: 0x5, minor: 0x09 };
const DOOR_BREAK_IN = { major: 0x5, minor: 0x1b };
const DOOR_OPENED = { major: 0x5, minor: 0x19 };
const TAMPER = { major: 0x1, minor: 0x404 };
/** Кода нет в таблице драйвера: вид alarm.unknown — категория «тревога», но в отчёт он не попадает. */
const UNKNOWN_ALARM = { major: 0x1, minor: 0x7777 };

const kindOf = (row: EventRow) => row.kind;

/**
 * `terminalEventsSql` (шаг 156) — строки терминала выбранных категорий каталога
 * для «Нарушений»: отказы, двери, тревоги. Как у `effectivePassagesSql` (шаг 140):
 * категории, границы периода, сужение области. Строки — `prisma.event.createMany`.
 */
describe('terminalEventsSql — события терминала по категории', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const base = new Date(Math.floor(Date.now() / 1000) * 1000);
  const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);
  let serialNo = 0n;

  beforeAll(async () => {
    database = await createIsolatedPrisma('terminal-events');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database.close();
  });

  interface TerminalRow {
    deviceId: string;
    occurredAt: Date;
    code: { major: number; minor: number };
    personaId?: string | null;
    departmentId?: string | null;
    fromTerritoryId?: number | null;
    toTerritoryId?: number | null;
    cardNo?: string | null;
  }

  async function terminal(row: TerminalRow): Promise<void> {
    const data: Prisma.EventCreateManyInput = {
      occurredAt: row.occurredAt,
      deviceId: row.deviceId,
      deviceNameSnapshot: 'Проходная',
      serialNo: ++serialNo,
      major: row.code.major,
      minor: row.code.minor,
      kind: isapiEventKind(row.code.major, row.code.minor),
      receivedAt: row.occurredAt,
      personaId: row.personaId ?? null,
      departmentId: row.departmentId ?? null,
      fromTerritoryId: row.fromTerritoryId ?? null,
      toTerritoryId: row.toTerritoryId ?? null,
      cardNo: row.cardNo ?? null,
    };
    await prisma.event.createMany({ data: [data] });
  }

  async function events(scope: Partial<PassageScope>, categories: readonly TerminalEventCategory[]): Promise<EventRow[]> {
    return prisma.$queryRaw<EventRow[]>`SELECT * FROM (${terminalEventsSql(
      { source: eventsSourceSql(false), from: at(-60), to: at(24 * 60), ...scope },
      categories,
    )}) t ORDER BY t.occurred_at, t.id`;
  }

  it('категории — по виду: отказы — только отказы, двери — только двери, тревоги без неизвестного кода', async () => {
    const door = crypto.randomUUID();
    await terminal({ deviceId: door, occurredAt: at(1), code: FACE_ACCESS, personaId: crypto.randomUUID() });
    await terminal({ deviceId: door, occurredAt: at(2), code: FACE_DENIED, personaId: crypto.randomUUID() });
    await terminal({ deviceId: door, occurredAt: at(3), code: CARD_UNKNOWN, cardNo: '0012345678' });
    await terminal({ deviceId: door, occurredAt: at(4), code: DOOR_BREAK_IN });
    await terminal({ deviceId: door, occurredAt: at(5), code: DOOR_OPENED });
    await terminal({ deviceId: door, occurredAt: at(6), code: EXIT_BUTTON_PRESSED_CODE });
    await terminal({ deviceId: door, occurredAt: at(7), code: TAMPER });
    await terminal({ deviceId: door, occurredAt: at(8), code: UNKNOWN_ALARM });

    const denied = await events({ deviceIds: [door] }, ['denied']);
    expect(denied.map(kindOf)).toEqual(['denied.faceMismatch', 'denied.cardUnknown']);
    // Отказ без сотрудника тоже здесь — условия на сотрудника нет; номер карты — в строке.
    expect(denied[1]).toMatchObject({ persona_id: null, card_no: '0012345678' });

    expect((await events({ deviceIds: [door] }, ['door'])).map(kindOf)).toEqual(['door.forcedOpen', 'door.opened']);
    expect((await events({ deviceIds: [door] }, ['alarm'])).map(kindOf)).toEqual(['alarm.caseTampered']);
    expect((await events({ deviceIds: [door] }, ['denied', 'door'])).length).toBe(4);
    expect(await events({ deviceIds: [door] }, [])).toEqual([]);
  });

  it('записи аудита не попадают', async () => {
    const door = crypto.randomUUID();
    await prisma.event.create({
      data: { type: 'device.updated', summary: 'Изменено устройство', occurredAt: at(10), deviceId: door },
    });

    expect(await events({ deviceIds: [door] }, ['denied', 'door', 'alarm', 'device', 'remote', 'button'])).toEqual([]);
  });

  it('границы периода: from включительно, to исключительно', async () => {
    const door = crypto.randomUUID();
    const [before, first, last, after] = ['1', '2', '3', '4'];
    await terminal({ deviceId: door, occurredAt: new Date(at(20).getTime() - 1), code: CARD_UNKNOWN, cardNo: before });
    await terminal({ deviceId: door, occurredAt: at(20), code: CARD_UNKNOWN, cardNo: first });
    await terminal({ deviceId: door, occurredAt: new Date(at(30).getTime() - 1), code: CARD_UNKNOWN, cardNo: last });
    await terminal({ deviceId: door, occurredAt: at(30), code: CARD_UNKNOWN, cardNo: after });

    const rows = await events({ from: at(20), to: at(30), deviceIds: [door] }, ['denied']);
    expect(rows.map((row) => row.card_no)).toEqual([first, last]);
  });

  it('сужение по сотруднику, подразделению, двери, зоне; пустой список — ничего', async () => {
    const [door, otherDoor] = [crypto.randomUUID(), crypto.randomUUID()];
    const [ivanov, petrov] = [crypto.randomUUID(), crypto.randomUUID()];
    const [sales, engineering] = [crypto.randomUUID(), crypto.randomUUID()];
    const office = 900_101;
    await terminal({ deviceId: door, occurredAt: at(40), code: FACE_DENIED, personaId: ivanov, departmentId: sales, toTerritoryId: office });
    await terminal({ deviceId: otherDoor, occurredAt: at(41), code: FACE_DENIED, personaId: petrov, departmentId: engineering });
    await terminal({ deviceId: otherDoor, occurredAt: at(42), code: CARD_UNKNOWN, cardNo: '777' });

    const personas = (rows: EventRow[]) => rows.map((row) => row.persona_id);
    const both = { deviceIds: [door, otherDoor] };
    expect(personas(await events({ ...both, personaIds: [ivanov] }, ['denied']))).toEqual([ivanov]);
    // Подразделение — на момент события; отказ без сотрудника подразделения не имеет.
    expect(personas(await events({ ...both, departmentIds: [engineering] }, ['denied']))).toEqual([petrov]);
    expect(personas(await events({ deviceIds: [otherDoor] }, ['denied']))).toEqual([petrov, null]);
    expect(personas(await events({ ...both, territoryIds: [office] }, ['denied']))).toEqual([ivanov]);
    expect(await events({ ...both, personaIds: [] }, ['denied'])).toEqual([]);
    expect(await events({ ...both, departmentIds: [] }, ['denied'])).toEqual([]);
    expect(await events({ deviceIds: [] }, ['denied'])).toEqual([]);
  });
});
