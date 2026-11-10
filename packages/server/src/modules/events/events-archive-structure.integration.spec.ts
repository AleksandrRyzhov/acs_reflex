import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import type { JournalTable } from './events-partitions.catalog';

/**
 * Месяц переходит из `events` в `events_archive` и обратно через
 * `DETACH`/`ATTACH PARTITION` (ADR-0047, п. 7–8). Postgres принимает партицию,
 * только если у неё те же колонки и CHECK с теми же именами, а готовые индексы
 * подхватывает, только если определения совпадают, — иначе строит их заново,
 * переписывая месяц на SD. Следующая миграция, добавляющая колонку в `events`,
 * обязана добавить её и в `events_archive` — этот тест упадёт первым.
 */

type Structure = { columns: Set<string>; checks: Set<string>; indexes: Set<string> };

async function structureOf(prisma: PrismaClient, table: JournalTable): Promise<Structure> {
  const columns = await prisma.$queryRaw<Array<{ value: string }>>`
    SELECT a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS value
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = ${table} AND n.nspname = current_schema() AND a.attnum > 0 AND NOT a.attisdropped
  `;
  // Имя CHECK — часть структуры: ATTACH сопоставляет CHECK партиции с родителем по имени.
  const checks = await prisma.$queryRaw<Array<{ value: string }>>`
    SELECT con.conname || ' ' || pg_get_constraintdef(con.oid) AS value
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = ${table} AND n.nspname = current_schema() AND con.contype = 'c'
  `;
  const indexes = await prisma.$queryRaw<Array<{ value: string }>>`
    SELECT pg_get_indexdef(i.indexrelid) AS value
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = ${table} AND n.nspname = current_schema()
  `;
  return {
    columns: new Set(columns.map((row) => row.value)),
    checks: new Set(checks.map((row) => row.value)),
    // Без имени индекса и таблицы: «CREATE UNIQUE INDEX x ON ONLY public.events USING btree (…)» → «UNIQUE USING btree (…)».
    indexes: new Set(indexes.map((row) => row.value.replace(/^CREATE (UNIQUE )?INDEX \S+ ON (ONLY )?\S+ /, '$1'))),
  };
}

/** Расхождения двух таблиц: что есть только у одной из них. Пусто — структура совпадает. */
function differences(events: Structure, archive: Structure): string[] {
  const result: string[] = [];
  for (const part of ['columns', 'checks', 'indexes'] as const) {
    for (const value of events[part]) if (!archive[part].has(value)) result.push(`${part}: only events — ${value}`);
    for (const value of archive[part]) if (!events[part].has(value)) result.push(`${part}: only events_archive — ${value}`);
  }
  return result;
}

describe('структура events_archive совпадает с events', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-archive-structure');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  it('структура events_archive совпадает с events: колонки, CHECK (с именами), индексы без имён', async () => {
    const events = await structureOf(prisma, 'events');
    const archive = await structureOf(prisma, 'events_archive');

    // Сверка не пустая сама по себе: в журнале десятки колонок, два CHECK и пять индексов.
    expect(events.columns.size).toBeGreaterThan(30);
    expect([...events.checks].map((value) => value.split(' ')[0]).sort()).toEqual(['events_kind', 'events_movement']);
    expect(events.indexes.size).toBe(5);
    expect(differences(events, archive)).toEqual([]);
  });

  it('архив партиционирован по occurred_at, без партиций и без своей последовательности id', async () => {
    const [parent] = await prisma.$queryRaw<Array<{ kind: string; partitions: number; idDefault: string | null }>>`
      SELECT
        c.relkind::text AS kind,
        (SELECT count(*)::int FROM pg_inherits i WHERE i.inhparent = c.oid) AS partitions,
        (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
          WHERE d.adrelid = c.oid AND a.attname = 'id') AS "idDefault"
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = 'events_archive' AND n.nspname = current_schema()
    `;
    expect(parent).toEqual({ kind: 'p', partitions: 0, idDefault: null });
  });

  it('новая колонка только в events — сверка её находит (тест ловит забытую миграцию архива)', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "events" ADD COLUMN "forgotten_in_archive" TEXT');
    try {
      const diff = differences(await structureOf(prisma, 'events'), await structureOf(prisma, 'events_archive'));
      expect(diff).toEqual(['columns: only events — forgotten_in_archive text']);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "events" DROP COLUMN "forgotten_in_archive"');
    }
  });
});
