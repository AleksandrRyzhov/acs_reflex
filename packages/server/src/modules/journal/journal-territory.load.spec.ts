import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { EventsPartitionService } from '../events/events-partition.service';
import { EventsArchiveState } from '../events/events-archive-state';
import { JournalRepository, type JournalFilter } from './journal.repository';

const DAY_MS = 24 * 3_600_000;
const DAYS = 31;
const ROWS_PER_DAY = 50_000;
const TOTAL = DAYS * ROWS_PER_DAY;
const ZONES = 20;
/** Зона 20 — «редкая»: каждая двухсотая строка (0,5 %). Остальные 19 делят остаток поровну. */
const RARE_ZONE = ZONES;
const RARE_EVERY = 200;
const FREQUENT_ZONE = 1;

/**
 * Шаг 134, ADR-0025, п. 9: фильтр журнала по зоне без индекса. Строки
 * терминала пишутся с направлением, индекса по зонам нет — запрос ограничен
 * периодом и идёт обратным проходом по PK `(occurred_at, id)`.
 *
 * 31 день × 50 000 строк — одним `INSERT … SELECT generate_series`, не через
 * приём: замеряется чтение. Зоны — номера без строк `territories` (FK у
 * `events` нет); имена — забота сервиса, а не этого запроса.
 *
 * Файл идёт вне параллельного прогона (`test:load`): под соседними потоками
 * замер показывал бы загрузку машины.
 */
describe('Журнал — фильтр по зоне на 1,55 млн строк терминала', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const repository = new JournalRepository();
  const now = Date.now();

  beforeAll(async () => {
    database = await createIsolatedPrisma('journal-territory-load', { durable: true });
    prisma = database.prisma;

    const days = Array.from({ length: DAYS + 1 }, (_, day) => new Date(now - day * DAY_MS));
    await new EventsPartitionService(prisma as never, 3_600_000, new EventsArchiveState(prisma as never)).ensurePartitionsFor(days);

    // Строка g: время равномерно за 31 день (g = 1 — самая новая); направление —
    // вход в зону снаружи, у редкой зоны — каждая двухсотая строка.
    const started = performance.now();
    await prisma.$executeRawUnsafe(`
      INSERT INTO "events"
        ("occurred_at", "device_id", "device_name_snapshot", "serial_no", "major", "minor", "kind", "received_at",
         "from_territory_id", "to_territory_id")
      SELECT ts, '00000000-0000-4000-8000-000000000134'::uuid, 'Проходная', g, 5, 75, 'passage.face', ts,
             NULL,
             CASE WHEN g % ${RARE_EVERY} = 0 THEN ${RARE_ZONE} ELSE 1 + g % ${ZONES - 1} END
      FROM generate_series(1, ${TOTAL}) AS g,
           LATERAL (SELECT to_timestamp(${now / 1000} - g * ${(DAYS * DAY_MS) / 1000 / TOTAL}::float8) AS ts) AS t
    `);
    await prisma.$executeRawUnsafe('ANALYZE "events"');
    console.log(`Заполнение ${TOTAL} строк: ${((performance.now() - started) / 1000).toFixed(1)} с`);
  }, 600_000);

  afterAll(async () => {
    await database?.close();
  });

  /** Фильтр, как его собирает JournalService при `territories`: записи аудита не выводятся. */
  function filter(from: Date, territoryIds: number[]): JournalFilter {
    return {
      from,
      to: undefined,
      audit: null,
      access: () => true,
      personaIds: undefined,
      deviceIds: undefined,
      departmentIds: undefined,
      territoryIds,
      actorIds: undefined,
      search: undefined,
      cursor: undefined,
      after: undefined,
    };
  }

  /** Медиана 15 прогонов после прогрева — как в personas.list.load.spec.ts. */
  async function medianMs(query: JournalFilter): Promise<{ median: number; rows: number }> {
    const warm = await repository.findPage(prisma, query);
    const durations: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const start = performance.now();
      await repository.findPage(prisma, query);
      durations.push(performance.now() - start);
    }
    durations.sort((a, b) => a - b);
    return { median: durations[Math.floor(durations.length / 2)]!, rows: warm.length };
  }

  it('первая страница за сутки по частой зоне — < 50 мс', async () => {
    const { median, rows } = await medianMs(filter(new Date(now - DAY_MS), [FREQUENT_ZONE]));
    console.log(`Частая зона, сутки: медиана ${median.toFixed(1)} мс`);
    expect(rows).toBe(51);
    expect(median).toBeLessThan(50);
  });

  it('первая страница за 31 день по редкой зоне — < 500 мс', async () => {
    const { median, rows } = await medianMs(filter(new Date(now - DAYS * DAY_MS), [RARE_ZONE]));
    console.log(`Редкая зона, 31 день: медиана ${median.toFixed(1)} мс`);
    expect(rows).toBe(51);
    expect(median).toBeLessThan(500);
  });
});
