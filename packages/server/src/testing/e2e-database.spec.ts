import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from './e2e-database';

/**
 * Снимок тестовой схемы (шаг 98): схема файла должна совпадать со схемой
 * public, которую держит prisma migrate, — таблицы, партиции, ограничения,
 * индексы. Снимок собирается запросом к каталогу и не знает про особые
 * случаи: партиционированный журнал events (ADR-0023) с частичными
 * индексами, уникальным ключом, CHECK-ами на родителе и номером строки из
 * последовательности — ровно то, что он мог бы молча потерять.
 */
describe('createIsolatedPrisma: снимок схемы', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let schema: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('schema-snapshot');
    prisma = database.prisma;
    const [row] = await prisma.$queryRaw<Array<{ schema: string }>>`SELECT current_schema() AS schema`;
    schema = row!.schema;
  });

  afterAll(async () => {
    await database?.close();
  });

  async function tables(namespace: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ entry: string }>>`
      SELECT concat_ws(' ', c.relname, c.relkind, p.relname, pg_get_expr(c.relpartbound, c.oid)) AS entry
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
      LEFT JOIN pg_class p ON p.oid = i.inhparent
      WHERE n.nspname = ${namespace} AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
      ORDER BY 1
    `;
    return rows.map((row) => row.entry);
  }

  /**
   * Определения без имени схемы и без скобок: снимок пересоздаёт CHECK из
   * вывода pg_get_constraintdef, и Postgres печатает переразобранное выражение
   * с другой расстановкой скобок — `((a) AND (b)) AND (c)` против `(a) AND (b) AND (c)`.
   * Именованные NOT NULL (Postgres 18) не сравниваются: снимок переносит
   * NOT NULL колонкой, а имя такого ограничения ни на что не влияет.
   */
  async function constraints(namespace: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ entry: string }>>`
      SELECT concat_ws(' ', c.relname, con.conname,
               translate(replace(pg_get_constraintdef(con.oid), quote_ident(${namespace}) || '.', ''), '()', '')) AS entry
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${namespace} AND c.relname <> '_prisma_migrations' AND con.contype <> 'n'
      ORDER BY 1
    `;
    return rows.map((row) => row.entry);
  }

  async function indexes(namespace: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ entry: string }>>`
      SELECT replace(indexdef, quote_ident(${namespace}) || '.', '') AS entry
      FROM pg_indexes
      WHERE schemaname = ${namespace} AND tablename <> '_prisma_migrations'
      ORDER BY 1
    `;
    return rows.map((row) => row.entry);
  }

  it('таблицы и партиции — как в public', async () => {
    const copied = await tables(schema);
    expect(copied).toEqual(await tables('public'));
    // Журнал остался партиционированным, а не обычной таблицей.
    expect(copied).toContain('events p');
    expect(copied.some((entry) => entry.startsWith('events_') && entry.includes(' events FOR VALUES'))).toBe(true);
  });

  it('ограничения — как в public, включая унаследованные партициями', async () => {
    const copied = await constraints(schema);
    expect(copied).toEqual(await constraints('public'));
    expect(copied).toContain('events events_direction CHECK direction = ANY ARRAY[1, 2]');
    expect(copied.some((entry) => entry.startsWith('events events_kind CHECK'))).toBe(true);
  });

  it('индексы — как в public, включая частичный индекс истории сотрудника', async () => {
    const copied = await indexes(schema);
    expect(copied).toEqual(await indexes('public'));
    expect(copied).toContain(
      'CREATE INDEX events_persona_id_occurred_at_id_idx ON ONLY events USING btree (persona_id, occurred_at DESC, id DESC) WHERE (persona_id IS NOT NULL)',
    );
  });

  it('номер строки журнала — из своей последовательности тестовой схемы', async () => {
    const first = await prisma.event.create({ data: { type: 'system.started', summary: 'тест' } });
    const second = await prisma.event.create({ data: { type: 'system.started', summary: 'тест' } });
    expect(second.id).toBe(first.id + 1n);
  });
});
