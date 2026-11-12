import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { EVENTS_PARTITION_LOOKAHEAD_MONTHS } from './events-partition.constants';
import { EventsPartitionService } from './events-partition.service';
import { EventsArchiveState } from './events-archive-state';

/**
 * Integration: реальная (изолированная) БД. Партиционирование — ручной SQL
 * вне Prisma (шаг 42, ADR-0008); проверить его можно только на настоящем
 * Postgres, не на моке.
 *
 * Схема, которую выдаёт createIsolatedPrisma, уже содержит партиции на
 * текущий и следующие EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев — их
 * создаёт сама миграция. Тесты ниже опираются на это стартовое состояние и
 * на maintain(), вызванный вручную — не через реальный суточный таймер (тот
 * же приём, что у OutboxDispatcher.cleanup()).
 */
describe('EventsPartitionService', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-partition-service');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.event.deleteMany();
  });

  function createService(): EventsPartitionService {
    // Интервал таймера не используется тестами напрямую — maintain()
    // вызывается вручную, но конструктор его требует.
    return new EventsPartitionService(prisma as never, 3_600_000, new EventsArchiveState(prisma as never));
  }

  function monthStart(monthsFromNow: number): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsFromNow, 1));
  }

  function monthPartition(start: Date): string {
    return `events_${start.getUTCFullYear()}_${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  async function insertAuditEvent(occurredAt: Date): Promise<void> {
    await prisma.event.create({ data: { occurredAt, type: 'system.started', summary: 'тест' } });
  }

  async function insertTerminalEvent(occurredAt: Date): Promise<void> {
    await prisma.event.create({
      data: {
        deviceId: crypto.randomUUID(),
        serialNo: 1n,
        occurredAt,
        deviceNameSnapshot: 'Проходная',
        major: 5,
        minor: 75,
        kind: 'passage.face',
        receivedAt: new Date(),
      },
    });
  }

  async function partitionNames(): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ relname: string }>>`
      SELECT c.relname
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = 'events' AND n.nspname = current_schema()
      ORDER BY c.relname
    `;
    return rows.map((row) => row.relname);
  }

  it('событие с датой текущего месяца попадает в партицию текущего месяца', async () => {
    const occurredAt = new Date();
    await insertAuditEvent(occurredAt);

    const [row] = await prisma.$queryRaw<Array<{ partition: string }>>`
      SELECT tableoid::regclass::text AS partition FROM "events" WHERE occurred_at = ${occurredAt}
    `;

    expect(row?.partition).toBe(monthPartition(monthStart(0)));
  });

  it('событие с датой следующего месяца вставляется без ошибки — партиция создана заранее', async () => {
    // Не падает: партиция следующего месяца уже существует (создана
    // миграцией/предыдущим maintain()), а не только на момент наступления
    // этого месяца — иначе это ровно тот сбой из примечания к шагу 42
    // («проходная перестанет писать журнал в полночь 1-го числа»).
    await insertAuditEvent(monthStart(1));
    await insertTerminalEvent(monthStart(1));

    expect(await prisma.event.count()).toBe(2);
  });

  it('maintain() создаёт партиции на EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев вперёд', async () => {
    const service = createService();
    expect(service.monthsAhead()).toBeNull();

    await service.maintain();

    const names = await partitionNames();
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) expect(names).toContain(monthPartition(monthStart(i)));
    expect(service.monthsAhead()).toBe(EVENTS_PARTITION_LOOKAHEAD_MONTHS);
  });

  it('часы прыгнули вперёд — проверка запаса создаёт партиции, не дожидаясь суточного тика', async () => {
    const service = createService();
    // До первого успешного обслуживания запаса нет — проверка его запускает.
    await service.checkCoverage();
    expect(service.monthsAhead()).toBe(EVENTS_PARTITION_LOOKAHEAD_MONTHS);
    // Запаса хватает — проверка в памяти, без запроса к БД.
    expect(service.checkCoverage()).toBeUndefined();

    // Pi без RTC стартовал со временем последнего выключения, NTP перевёл часы на полгода.
    const jumped = new Date(monthStart(6).getTime() + 14 * 86_400_000);
    expect(service.monthsAhead(jumped)).toBe(0);
    await service.checkCoverage(jumped);

    const names = await partitionNames();
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) expect(names).toContain(monthPartition(monthStart(6 + i)));
    expect(service.monthsAhead(jumped)).toBe(EVENTS_PARTITION_LOOKAHEAD_MONTHS);
    await insertAuditEvent(jumped);
  });

  it('часы ушли назад в месяц без партиции — проверка запаса создаёт её, запись в журнал не падает', async () => {
    const service = createService();
    await service.maintain();
    expect(service.checkCoverage()).toBeUndefined();

    // Время перевели руками на годы назад уже после старта: coveredUntil впереди, запас «есть».
    const back = new Date(Date.UTC(2001, 5, 15));
    await expectRejects(() => insertAuditEvent(back));
    await service.checkCoverage(back);

    expect(await partitionNames()).toContain('events_2001_06');
    await insertAuditEvent(back);
  });

  it('журнал бессрочный: maintain() не удаляет партиции прошлых месяцев (ADR-0023, п. 7)', async () => {
    const from = new Date(Date.UTC(2000, 0, 1));
    const to = new Date(Date.UTC(2000, 1, 1));
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "events_2000_01" PARTITION OF "events" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
    await insertTerminalEvent(new Date(Date.UTC(2000, 0, 15)));

    await createService().maintain();

    expect(await partitionNames()).toContain('events_2000_01');
    expect(await prisma.event.count({ where: { occurredAt: { lt: to } } })).toBe(1);
  });

  it('oldestPartitionStart — начало самой старой партиции: раньше системы на объекте ещё не было', async () => {
    const service = createService();
    const before = await service.oldestPartitionStart();

    await service.ensurePartitionsFor([new Date(Date.UTC(1998, 4, 20))]);

    expect(await service.oldestPartitionStart()).toEqual(new Date(Date.UTC(1998, 4, 1)));
    expect(before!.getTime()).toBeGreaterThan(Date.UTC(1998, 4, 1));
  });

  it('запрос журнала по диапазону дат читает данные из двух разных месяцев', async () => {
    const thisMonth = monthStart(0);
    const nextMonth = monthStart(1);
    await insertAuditEvent(thisMonth);
    await insertTerminalEvent(nextMonth);

    const rows = await prisma.event.findMany({
      where: { occurredAt: { gte: thisMonth, lte: nextMonth } },
      orderBy: { occurredAt: 'asc' },
    });

    expect(rows).toHaveLength(2);
  });

  it('вставка в месяц без партиции падает — DEFAULT-партиции нет', async () => {
    await expectRejects(() => insertTerminalEvent(new Date(Date.UTC(2002, 5, 15))));
  });

  it('ensurePartitionsFor создаёт партиции прошлых месяцев — догон после долгого офлайна', async () => {
    const june = new Date(Date.UTC(2003, 5, 30, 23, 59, 59, 999));
    const august = new Date(Date.UTC(2003, 7, 1));

    await createService().ensurePartitionsFor([june, august, june]);

    const names = await partitionNames();
    expect(names).toContain('events_2003_06');
    expect(names).toContain('events_2003_08');
    // Только месяцы переданных дат, без заполнения промежутка.
    expect(names).not.toContain('events_2003_07');
    await insertTerminalEvent(june);
    await insertAuditEvent(august);
    expect(await prisma.event.count({ where: { occurredAt: { in: [june, august] } } })).toBe(2);
  });

  it('ensurePartitionsFor идемпотентен и выдерживает одновременные вызовы за один месяц', async () => {
    const service = createService();
    const date = new Date(Date.UTC(2004, 1, 10));

    // Два устройства догоняют один и тот же месяц одновременно.
    await Promise.all([service.ensurePartitionsFor([date]), service.ensurePartitionsFor([date]), service.maintain()]);
    await service.ensurePartitionsFor([date]);

    expect((await partitionNames()).filter((name) => name === 'events_2004_02')).toHaveLength(1);
  });
});
