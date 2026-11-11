import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import type { JournalTable } from './events-partitions.catalog';
import { EVENT_COLUMNS, eventsSourceSql } from './events-source.sql';

/**
 * `eventsSourceSql(true)` — `UNION ALL` двух таблиц по списку `EVENT_COLUMNS`
 * (ADR-0047, п. 16). `UNION ALL` сопоставляет колонки по позиции: колонка,
 * добавленная в `events` и забытая в списке, молча пропала бы из отчётов с
 * архивом, а разный порядок перепутал бы значения. Тест сверяет список с
 * `information_schema` обеих таблиц.
 */
describe('источник строк журнала — eventsSourceSql', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-source');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  const columnsOf = async (table: JournalTable) =>
    (
      await prisma.$queryRaw<Array<{ column_name: string }>>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ${table}
        ORDER BY ordinal_position`
    ).map((row) => row.column_name);

  it('EVENT_COLUMNS совпадает с колонками events из information_schema', async () => {
    expect<string[]>([...EVENT_COLUMNS]).toEqual(await columnsOf('events'));
    expect<string[]>([...EVENT_COLUMNS]).toEqual(await columnsOf('events_archive'));
  });

  it('без архива — events, с архивом — обе таблицы, псевдоним ставит вызывающий', async () => {
    expect(eventsSourceSql(false).sql).toBe('events');
    const withArchive = eventsSourceSql(true).sql;
    expect(withArchive).toContain('FROM events UNION ALL SELECT');
    expect(withArchive).toContain('FROM events_archive)');
    expect(withArchive.trim().endsWith(')')).toBe(true);

    // Запрос с псевдонимом исполняется на пустых таблицах.
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM ${eventsSourceSql(true)} e`;
    expect(Number(rows[0]!.count)).toBe(0);
  });
});
