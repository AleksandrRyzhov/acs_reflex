import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { AuditWriter } from '../audit/audit.writer';
import { EVENTS_PARTITION_LOOKAHEAD_MONTHS } from './events-partition.constants';
import { EventsPartitionService } from './events-partition.service';

/**
 * Integration: реальная (изолированная) БД. Партиционирование — ручной SQL
 * вне Prisma (шаг 42, ADR-0008); проверить его можно только на настоящем
 * Postgres, не на моке.
 *
 * Схема, которую выдаёт createIsolatedPrisma, уже содержит партиции на
 * текущий и следующие EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев — их
 * создаёт сама миграция (см. migration.sql). Тесты ниже опираются на это
 * стартовое состояние и на maintain(), вызванный вручную — не через
 * реальный суточный таймер (тот же приём, что у OutboxDispatcher.cleanup()).
 */
describe('EventsPartitionService', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let audit: AuditWriter;

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-partition-service');
    prisma = database.prisma;
    audit = new AuditWriter();
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
  });

  const noopPoker: OutboxPoker = { poke: () => {} };

  function createService(retentionDays = 365, accessEventsRetentionDays = 0): EventsPartitionService {
    const domainEvents = new DomainEventsService();
    // Интервал таймера не используется тестами напрямую — maintain()
    // вызывается вручную, но конструктор его требует.
    return new EventsPartitionService(
      prisma as never,
      domainEvents,
      audit,
      noopPoker,
      3_600_000,
      retentionDays,
      accessEventsRetentionDays,
    );
  }

  function monthStart(monthsFromNow: number): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsFromNow, 1));
  }

  async function insertEvent(occurredAt: Date, type = 'system.started'): Promise<void> {
    await prisma.$executeRaw`
      INSERT INTO "events" (id, occurred_at, type, summary)
      VALUES (${crypto.randomUUID()}, ${occurredAt}, ${type}, 'тест')
    `;
  }

  async function partitionNames(table: 'events' | 'access_events' = 'events'): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ relname: string }>>`
      SELECT c.relname
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = ${table} AND n.nspname = current_schema()
      ORDER BY c.relname
    `;
    return rows.map((row) => row.relname);
  }

  function monthPartition(table: string, start: Date): string {
    return `${table}_${start.getUTCFullYear()}_${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  async function createStalePartition(table: string, year: number, month: number): Promise<string> {
    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));
    const name = monthPartition(table, from);
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "${name}" PARTITION OF "${table}" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
    return name;
  }

  async function insertAccessEvent(occurredAt: Date): Promise<void> {
    await prisma.accessEvent.create({
      data: {
        deviceId: crypto.randomUUID(),
        serialNo: 1n,
        occurredAt,
        deviceNameSnapshot: 'Проходная',
        major: 5,
        minor: 75,
        receivedAt: new Date(),
      },
    });
  }

  it('событие с датой текущего месяца попадает в партицию текущего месяца', async () => {
    const occurredAt = new Date();
    await insertEvent(occurredAt);

    const [row] = await prisma.$queryRaw<Array<{ partition: string }>>`
      SELECT tableoid::regclass::text AS partition FROM "events" WHERE occurred_at = ${occurredAt}
    `;

    const expected = `events_${monthStart(0).getUTCFullYear()}_${String(monthStart(0).getUTCMonth() + 1).padStart(2, '0')}`;
    expect(row?.partition).toBe(expected);
  });

  it('событие с датой следующего месяца вставляется без ошибки — партиция создана заранее', async () => {
    const nextMonth = monthStart(1);
    // Не падает: партиция events_<следующий месяц> уже существует
    // (создана миграцией/предыдущим maintain()), а не только на момент
    // наступления этого месяца — иначе это ровно тот сбой из примечания
    // к шагу 42 («проходная перестанет пускать в полночь 1-го числа»).
    await insertEvent(nextMonth);

    expect(await prisma.event.count()).toBe(1);
  });

  it('maintain() создаёт партиции на EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев вперёд', async () => {
    const service = createService();
    await service.maintain();

    const names = await partitionNames();
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
      const m = monthStart(i);
      const expected = `events_${m.getUTCFullYear()}_${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
      expect(names).toContain(expected);
    }
  });

  it('ротация удаляет партиции старше срока хранения и не трогает актуальные', async () => {
    // Партиция «из прошлого» — далеко за пределами любого разумного
    // retentionDays, создаётся вручную: миграция создаёт только текущий
    // месяц и запас вперёд, партиций в прошлом на свежей схеме нет.
    const staleFrom = new Date(Date.UTC(2000, 0, 1));
    const staleTo = new Date(Date.UTC(2000, 1, 1));
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "events_2000_01" PARTITION OF "events" FOR VALUES FROM ('${staleFrom.toISOString()}') TO ('${staleTo.toISOString()}')`,
    );

    const service = createService(365);
    await service.maintain();

    const names = await partitionNames();
    expect(names).not.toContain('events_2000_01');

    const currentName = `events_${monthStart(0).getUTCFullYear()}_${String(monthStart(0).getUTCMonth() + 1).padStart(2, '0')}`;
    expect(names).toContain(currentName);
  });

  it('запрос журнала по диапазону дат читает данные из двух разных месяцев', async () => {
    const thisMonth = monthStart(0);
    const nextMonth = monthStart(1);
    await insertEvent(thisMonth, 'system.started');
    await insertEvent(nextMonth, 'system.started');

    const rows = await prisma.event.findMany({
      where: { occurredAt: { gte: thisMonth, lte: nextMonth } },
      orderBy: { occurredAt: 'asc' },
    });

    expect(rows).toHaveLength(2);
  });

  it('ротация с удалёнными партициями записывает system.eventsRotated с числом удалённых партиций', async () => {
    const staleFrom = new Date(Date.UTC(1999, 0, 1));
    const staleTo = new Date(Date.UTC(1999, 1, 1));
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "events_1999_01" PARTITION OF "events" FOR VALUES FROM ('${staleFrom.toISOString()}') TO ('${staleTo.toISOString()}')`,
    );

    const service = createService(365);
    await service.maintain();

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'system.eventsRotated' } });
    expect(event.affectedCount).toBe(1);
    expect(event.summary).toBe('Удалено партиций журнала событий: 1');
  });

  it('ротация без устаревших партиций не пишет system.eventsRotated', async () => {
    const service = createService(365);
    await service.maintain();

    const event = await prisma.event.findFirst({ where: { type: 'system.eventsRotated' } });
    expect(event).toBeNull();
  });

  // Шаг 98: вторая таблица реестра.
  describe('access_events', () => {
    it('maintain() создаёт партиции access_events на EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев вперёд', async () => {
      await createService().maintain();

      const names = await partitionNames('access_events');
      for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
        expect(names).toContain(monthPartition('access_events', monthStart(i)));
      }
    });

    it('срок 0 — бессрочно: старые партиции проходов не удаляются и ротация не пишется', async () => {
      const stale = await createStalePartition('access_events', 2001, 3);

      await createService(365, 0).maintain();

      expect(await partitionNames('access_events')).toContain(stale);
      expect(await prisma.event.findFirst({ where: { type: 'system.accessEventsRotated' } })).toBeNull();
      await prisma.$executeRawUnsafe(`DROP TABLE "${stale}"`);
    });

    it('срок хранения проходов задан — устаревшие партиции удаляются, пишется system.accessEventsRotated', async () => {
      const stale = await createStalePartition('access_events', 2001, 4);

      await createService(365, 30).maintain();

      const names = await partitionNames('access_events');
      expect(names).not.toContain(stale);
      expect(names).toContain(monthPartition('access_events', monthStart(0)));
      const event = await prisma.event.findFirstOrThrow({ where: { type: 'system.accessEventsRotated' } });
      expect(event.affectedCount).toBe(1);
      expect(event.summary).toBe('Удалено партиций журнала проходов: 1');
      // Ротация проходов не трогает журнал аудита: у него свой срок.
      expect(await prisma.event.findFirst({ where: { type: 'system.eventsRotated' } })).toBeNull();
    });

    it('вставка в месяц без партиции падает — DEFAULT-партиции нет', async () => {
      await expectRejects(() => insertAccessEvent(new Date(Date.UTC(2002, 5, 15))));
    });

    it('ensurePartitionsFor создаёт партиции прошлых месяцев — догон после долгого офлайна', async () => {
      const june = new Date(Date.UTC(2003, 5, 30, 23, 59, 59, 999));
      const august = new Date(Date.UTC(2003, 7, 1));

      await createService().ensurePartitionsFor('access_events', [june, august, june]);

      const names = await partitionNames('access_events');
      expect(names).toContain('access_events_2003_06');
      expect(names).toContain('access_events_2003_08');
      // Только месяцы переданных дат, без заполнения промежутка.
      expect(names).not.toContain('access_events_2003_07');
      await insertAccessEvent(june);
      await insertAccessEvent(august);
      expect(await prisma.accessEvent.count({ where: { occurredAt: { in: [june, august] } } })).toBe(2);
    });

    it('ensurePartitionsFor идемпотентен и выдерживает одновременные вызовы за один месяц', async () => {
      const service = createService();
      const date = new Date(Date.UTC(2004, 1, 10));

      // Два устройства догоняют один и тот же месяц одновременно.
      await Promise.all([
        service.ensurePartitionsFor('access_events', [date]),
        service.ensurePartitionsFor('access_events', [date]),
        service.maintain(),
      ]);
      await service.ensurePartitionsFor('access_events', [date]);

      expect((await partitionNames('access_events')).filter((name) => name === 'access_events_2004_02')).toHaveLength(1);
    });
  });
});
