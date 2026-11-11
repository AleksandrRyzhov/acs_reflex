import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { moveMonthToArchiveForTest } from '../../testing/events-archive';
import { expectRejects } from '../../testing/expect-rejects';
import { EventsArchiveState } from './events-archive-state';
import { EventsPartitionService } from './events-partition.service';

/**
 * Граница архива, CHECK границ месяца и партиции месяцев раньше границы
 * (шаг 234, ADR-0047, п. 9, 11, 13). Своя база: архивные партиции остаются
 * между тестами и сдвинули бы «самую старую партицию» соседних спеков.
 */
describe('архив журнала: граница и партиции', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let state: EventsArchiveState;
  let partitions: EventsPartitionService;

  const utc = (year: number, month: number, day = 1) => new Date(Date.UTC(year, month - 1, day));

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-archive-partitions');
    prisma = database.prisma;
    state = new EventsArchiveState(prisma as never);
    partitions = new EventsPartitionService(prisma as never, 3_600_000, state);
  });

  afterAll(async () => {
    await database?.close();
  });

  async function parentOf(partition: string): Promise<string | null> {
    const rows = await prisma.$queryRaw<Array<{ parent: string }>>`
      SELECT p.relname AS parent
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = ${partition} AND n.nspname = current_schema()
    `;
    return rows[0]?.parent ?? null;
  }

  async function bounds(partition: string): Promise<{ validated: boolean } | null> {
    const rows = await prisma.$queryRaw<Array<{ validated: boolean }>>`
      SELECT con.convalidated AS validated
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = ${partition} AND n.nspname = current_schema() AND con.conname = ${`${partition}_bounds`}
    `;
    return rows[0] ?? null;
  }

  it('boundary() до первого чтения каталога — ошибка разработчика', () => {
    expect(() => new EventsArchiveState(prisma as never).boundary()).toThrow(/before refresh/);
  });

  it('пустой архив — граница null, всё пишется в events', async () => {
    expect(await state.refresh()).toBeNull();
    expect(state.boundary()).toBeNull();
    expect(state.tableFor(utc(2000, 1))).toBe('events');
  });

  it('после переноса двух месяцев граница — начало третьего; ровно граница — events', async () => {
    await moveMonthToArchiveForTest(prisma, utc(2025, 3), state);
    await moveMonthToArchiveForTest(prisma, utc(2025, 4), state);

    expect(state.boundary()).toEqual(utc(2025, 5));
    expect(state.tableFor(utc(2025, 4, 30))).toBe('events_archive');
    expect(state.tableFor(new Date(utc(2025, 5).getTime() - 1))).toBe('events_archive');
    expect(state.tableFor(utc(2025, 5))).toBe('events');
    // Новый экземпляр (перезапуск сервера) берёт ту же границу из каталога.
    const restarted = new EventsArchiveState(prisma as never);
    await restarted.onModuleInit();
    expect(restarted.boundary()).toEqual(utc(2025, 5));
  });

  it('месяц без партиции раньше границы — партиция создаётся в events_archive, позже — в events', async () => {
    await partitions.ensurePartitionsFor([utc(2025, 1, 15), utc(2025, 6, 10)]);

    expect(await parentOf('events_2025_01')).toBe('events_archive');
    expect(await parentOf('events_2025_06')).toBe('events');
    // Месяц уже в архиве — второй партиции с тем же именем в events не появляется.
    await partitions.ensurePartitionsFor([utc(2025, 3, 2)]);
    expect(await parentOf('events_2025_03')).toBe('events_archive');
  });

  it('ensurePartitionsFor сам перечитывает границу: перенос без refresh() не оставляет её устаревшей', async () => {
    const stale = new EventsArchiveState(prisma as never);
    const service = new EventsPartitionService(prisma as never, 3_600_000, stale);
    await service.ensurePartitionsFor([utc(2025, 6, 1)]);
    expect(stale.boundary()).toEqual(utc(2025, 5));
  });

  it('самая старая партиция — с учётом архива: поздние события архивного месяца правдоподобны', async () => {
    expect(await partitions.oldestPartitionStart()).toEqual(utc(2025, 1));
  });

  it('новая партиция создаётся сразу с проверенным CHECK границ — и в events, и в архиве', async () => {
    expect(await bounds('events_2025_06')).toEqual({ validated: true });
    expect(await bounds('events_2025_01')).toEqual({ validated: true });
  });

  it('ensureBoundsConstraint: у старой партиции без CHECK он появляется проверенным; строка вне границ не вставляется; повтор — без ошибок', async () => {
    // Партиция «как у существующей установки»: создана до шага 234, без CHECK.
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "events_2025_08" PARTITION OF "events" FOR VALUES FROM ('2025-08-01T00:00:00.000Z') TO ('2025-09-01T00:00:00.000Z')`,
    );
    await prisma.event.create({ data: { occurredAt: utc(2025, 8, 10), type: 'system.started', summary: 'тест' } });
    expect(await bounds('events_2025_08')).toBeNull();

    await partitions.ensureBoundsConstraint('events_2025_08');
    expect(await bounds('events_2025_08')).toEqual({ validated: true });

    // Напрямую в партицию, минуя маршрутизацию родителя, — CHECK не пускает.
    await expectRejects(() =>
      prisma.$executeRawUnsafe(
        `INSERT INTO "events_2025_08" (occurred_at, id, type, summary) VALUES ('2025-09-15T00:00:00Z', nextval('events_id_seq'), 'system.started', 'x')`,
      ),
    );
    await partitions.ensureBoundsConstraint('events_2025_08');
    expect(await bounds('events_2025_08')).toEqual({ validated: true });
  });

  it('ensureBoundsConstraint: CHECK добавлен NOT VALID, но не проверен (сбой посередине) — проверяет его', async () => {
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "events_2025_09" PARTITION OF "events" FOR VALUES FROM ('2025-09-01T00:00:00.000Z') TO ('2025-10-01T00:00:00.000Z')`,
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "events_2025_09" ADD CONSTRAINT "events_2025_09_bounds" CHECK (occurred_at >= '2025-09-01T00:00:00.000Z' AND occurred_at < '2025-10-01T00:00:00.000Z') NOT VALID`,
    );
    expect(await bounds('events_2025_09')).toEqual({ validated: false });

    await partitions.ensureBoundsConstraint('events_2025_09');
    expect(await bounds('events_2025_09')).toEqual({ validated: true });
  });

  it('ensureBoundsConstraint: чужое имя и несуществующая партиция — ошибка разработчика, DDL не выполняется', async () => {
    const message = async (name: string) => String(await expectRejects(() => partitions.ensureBoundsConstraint(name)));
    expect(await message('events"; DROP TABLE events; --')).toContain('Not a journal partition name');
    expect(await message('events_2025_13')).toContain('Not a journal partition name');
    expect(await message('events_1990_01')).toContain('Journal partition not found');
  });
});
