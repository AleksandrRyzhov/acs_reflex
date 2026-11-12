import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Prisma, PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { EventsPartitionService } from '../../events/events-partition.service';
import { EventsArchiveState } from '../../events/events-archive-state';
import { PRESENCE_LOOKBACK_DAYS, presenceSql, type PresenceScope } from './presence.sql';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

interface PresenceRow {
  persona_id: string;
  department_id: string;
  territory_id: number;
  since: Date;
  device_id: string;
}

// «Нажата кнопка выхода» — код, как его пишет терминал (вид — button.exitPressed).
const EXIT_BUTTON_PRESSED_CODE = { major: 0x5, minor: 0x17 } as const;

const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * `presenceSql` — «кто где» по последнему состоявшемуся проходу с направлением
 * (ADR-0029, п. 4). Сотрудники и подразделения — настоящие строки (фрагмент
 * берёт активных через `activePersonasSql`), зоны и двери в журнале — просто id.
 * Каждый сценарий смотрит только на своих сотрудников.
 */
describe('presenceSql — кто на объекте', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let partitions: EventsPartitionService;
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MINUTE);
  const OFFICE = 1;
  const WAREHOUSE = 2;
  let serialNo = 0n;
  let departmentId: string;
  let groupId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('presence');
    prisma = database.prisma;
    partitions = new EventsPartitionService(prisma as never, 3_600_000, new EventsArchiveState(prisma as never));
    departmentId = (await prisma.department.create({ data: { name: 'Офис', parentId: null } })).id;
    groupId = (await prisma.accessGroup.create({ data: { name: 'Все', slot: 1 } })).id;
  });

  afterAll(async () => {
    await database.close();
  });

  async function persona(department = departmentId): Promise<string> {
    const created = await prisma.persona.create({
      data: { lastName: 'Иванов', firstName: 'Иван', searchName: 'иванов иван', departmentId: department, accessGroupId: groupId },
    });
    return created.id;
  }

  interface TerminalRow {
    personaId: string | null;
    occurredAt: Date;
    from?: number | null;
    to?: number | null;
    code?: { major: number; minor: number };
    departmentId?: string;
  }

  /** Строка терминала; возвращает ключ строки для итога датчика. */
  async function terminal(row: TerminalRow): Promise<{ occurredAt: Date; deviceId: string; serialNo: bigint }> {
    const code = row.code ?? FACE_ACCESS;
    const deviceId = crypto.randomUUID();
    const data: Prisma.EventCreateManyInput = {
      occurredAt: row.occurredAt,
      deviceId,
      deviceNameSnapshot: 'Проходная',
      serialNo: ++serialNo,
      major: code.major,
      minor: code.minor,
      kind: isapiEventKind(code.major, code.minor),
      receivedAt: row.occurredAt,
      personaId: row.personaId,
      departmentId: row.departmentId ?? departmentId,
      fromTerritoryId: row.from ?? null,
      toTerritoryId: row.to ?? null,
    };
    await partitions.ensurePartitionsFor([row.occurredAt]);
    await prisma.event.createMany({ data: [data] });
    return { occurredAt: row.occurredAt, deviceId, serialNo };
  }

  /** Сотрудник → зона, где он сейчас. */
  async function inside(scope: Partial<PresenceScope> = {}): Promise<Map<string, number>> {
    const rows = await prisma.$queryRaw<PresenceRow[]>(presenceSql({ now, ...scope }));
    return new Map(rows.map((row) => [row.persona_id, row.territory_id]));
  }

  it('вход в зону — человек внутри этой зоны', async () => {
    const ivanov = await persona();
    const key = await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });

    const rows = await prisma.$queryRaw<PresenceRow[]>(presenceSql({ now }));
    const row = rows.find((r) => r.persona_id === ivanov);
    expect(row).toEqual({
      persona_id: ivanov,
      department_id: departmentId,
      territory_id: OFFICE,
      since: key.occurredAt,
      device_id: key.deviceId,
    });
  });

  it('выход наружу — человека нет', async () => {
    const ivanov = await persona();
    await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });
    await terminal({ personaId: ivanov, occurredAt: ago(10), from: OFFICE, to: null });

    expect((await inside()).has(ivanov)).toBe(false);
  });

  it('переход Офис → Склад — внутри Склада', async () => {
    const ivanov = await persona();
    await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });
    await terminal({ personaId: ivanov, occurredAt: ago(10), from: OFFICE, to: WAREHOUSE });

    expect((await inside()).get(ivanov)).toBe(WAREHOUSE);
  });

  it('отказ от прохода (abandoned) не меняет положение', async () => {
    const ivanov = await persona();
    await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });
    const abandoned = await terminal({ personaId: ivanov, occurredAt: ago(10), from: OFFICE, to: null });
    await prisma.passageOutcome.create({ data: { ...abandoned, outcome: 'abandoned' } });

    expect((await inside()).get(ivanov)).toBe(OFFICE);
  });

  it('нажатие кнопки выхода не выводит человека', async () => {
    const ivanov = await persona();
    await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });
    // Кнопка человека не знает: строка без сотрудника, но с направлением кнопки.
    await terminal({ personaId: null, occurredAt: ago(10), from: OFFICE, to: null, code: EXIT_BUTTON_PRESSED_CODE });

    expect((await inside()).get(ivanov)).toBe(OFFICE);
  });

  it('проход без направления не обнуляет положение', async () => {
    const ivanov = await persona();
    await terminal({ personaId: ivanov, occurredAt: ago(30), from: null, to: OFFICE });
    await terminal({ personaId: ivanov, occurredAt: ago(10), from: null, to: null });

    expect((await inside()).get(ivanov)).toBe(OFFICE);
  });

  it('последний проход старше 14 дней — человека нет', async () => {
    const old = await persona();
    const recent = await persona();
    await terminal({ personaId: old, occurredAt: new Date(now.getTime() - PRESENCE_LOOKBACK_DAYS * DAY - MINUTE), to: OFFICE });
    await terminal({ personaId: recent, occurredAt: new Date(now.getTime() - PRESENCE_LOOKBACK_DAYS * DAY + MINUTE), to: OFFICE });

    const result = await inside();
    expect(result.has(old)).toBe(false);
    expect(result.get(recent)).toBe(OFFICE);
  });

  it('удалённый сотрудник не показывается', async () => {
    const deleted = await persona();
    await terminal({ personaId: deleted, occurredAt: ago(30), to: OFFICE });
    await prisma.persona.update({ where: { id: deleted }, data: { deletedAt: new Date() } });

    expect((await inside()).has(deleted)).toBe(false);
  });

  it('фильтр по подразделению — текущему, с вложенными', async () => {
    const parent = (await prisma.department.create({ data: { name: 'Производство', parentId: null } })).id;
    const child = (await prisma.department.create({ data: { name: 'Цех 1', parentId: parent } })).id;
    const other = (await prisma.department.create({ data: { name: 'Бухгалтерия', parentId: null } })).id;
    const worker = await persona(child);
    const accountant = await persona(other);
    // Проход записан с прежним подразделением — фильтр по текущему, а не «на момент прохода».
    await terminal({ personaId: worker, occurredAt: ago(30), to: OFFICE, departmentId: other });
    await terminal({ personaId: accountant, occurredAt: ago(30), to: OFFICE, departmentId: child });

    const departmentIds = await new DepartmentsRepository().findSubtreeIdsMany(prisma, [parent]);
    const result = await inside({ departmentIds });
    expect([...result.keys()]).toEqual([worker]);
    expect((await inside({ departmentIds: [] })).size).toBe(0);
  });

  it('фильтр по зонам', async () => {
    const inOffice = await persona();
    const inWarehouse = await persona();
    await terminal({ personaId: inOffice, occurredAt: ago(30), to: OFFICE });
    await terminal({ personaId: inWarehouse, occurredAt: ago(30), to: WAREHOUSE });

    const result = await inside({ territoryIds: [WAREHOUSE] });
    expect(result.has(inOffice)).toBe(false);
    expect(result.get(inWarehouse)).toBe(WAREHOUSE);
    expect([...result.values()].every((zone) => zone === WAREHOUSE)).toBe(true);
  });
});
