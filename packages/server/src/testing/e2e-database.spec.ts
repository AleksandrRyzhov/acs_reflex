import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import {
  createE2eDatabase,
  createIsolatedPrisma,
  migrationsFingerprint,
  prepareTestTemplate,
  sweepStaleTestDatabases,
  type IsolatedPrisma,
} from './e2e-database';

/**
 * База файла — копия шаблона с миграциями (шаг 201, ADR-0037). Проверяется то,
 * на что полагаются все спеки с БД: структура — от `prisma migrate deploy`,
 * базы файлов друг друга не видят, брошенное убирается, новая миграция даёт
 * новый шаблон.
 */
describe('база тестового файла — копия шаблона', () => {
  const serverUrl = process.env.TEST_DATABASE_URL!;
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('template-copy');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  async function databaseExists(name: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<Array<{ found: number }>>`SELECT 1 AS found FROM pg_database WHERE datname = ${name}`;
    return rows.length > 0;
  }

  it('применены все миграции из каталога, ни одна не откатана', async () => {
    const migrationsDir = fileURLToPath(new URL('../../prisma/migrations', import.meta.url));
    const entries = await readdir(migrationsDir, { withFileTypes: true });
    const expected = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

    const applied = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT migration_name AS name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name
    `;
    expect(applied.map((row) => row.name)).toEqual(expected);
  });

  it('журнал events партиционирован, номер строки — из своей последовательности', async () => {
    const [parent] = await prisma.$queryRaw<Array<{ kind: string; partitions: number }>>`
      SELECT c.relkind::text AS kind, (SELECT count(*)::int FROM pg_inherits i WHERE i.inhparent = c.oid) AS partitions
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = 'events' AND n.nspname = 'public'
    `;
    expect(parent?.kind).toBe('p');
    expect(parent?.partitions).toBeGreaterThan(0);

    const first = await prisma.event.create({ data: { type: 'system.started', summary: 'тест' } });
    const second = await prisma.event.create({ data: { type: 'system.started', summary: 'тест' } });
    expect(second.id).toBe(first.id + 1n);
  });

  it('базы двух файлов не видят строк друг друга', async () => {
    const other = await createIsolatedPrisma('template-copy-other');
    try {
      const name = `isolation-${randomUUID()}`;
      await prisma.position.create({ data: { name } });
      expect(await other.prisma.position.findUnique({ where: { name } })).toBeNull();
    } finally {
      await other.close();
    }
  });

  it('шаблон закрыт для подключений — случайный psql не сломает копирование', async () => {
    const template = await prepareTestTemplate(serverUrl);
    const [row] = await prisma.$queryRaw<Array<{ allowed: boolean }>>`
      SELECT datallowconn AS allowed FROM pg_database WHERE datname = ${template.name}
    `;
    expect(row?.allowed).toBe(false);
  });

  it('drop() удаляет базу и при открытом соединении', async () => {
    const dropped = await createE2eDatabase('template-drop');
    const name = new URL(dropped.databaseUrl).pathname.slice(1);
    const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: dropped.databaseUrl }) });
    await client.$queryRaw`SELECT 1`;

    await dropped.drop();

    expect(await databaseExists(name)).toBe(false);
    // Соединение оборвано сервером; отключение клиента — уже без ошибки для теста.
    await client.$disconnect().catch(() => undefined);
  });

  it('уборка удаляет базу файла старше 6 часов и не трогает свежую', async () => {
    const now = new Date();
    const stale = `reflex_t_${Math.floor(now.getTime() / 1000) - 7 * 3600}_sweep_stale`;
    const fresh = `reflex_t_${Math.floor(now.getTime() / 1000) - 60}_sweep_fresh`;
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${stale}"`);
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${fresh}"`);
    try {
      const removed = await sweepStaleTestDatabases(serverUrl, now);

      expect(removed).toContain(stale);
      expect(removed).not.toContain(fresh);
      expect(await databaseExists(stale)).toBe(false);
      expect(await databaseExists(fresh)).toBe(true);
    } finally {
      await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${stale}" WITH (FORCE)`);
      await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${fresh}" WITH (FORCE)`);
    }
  });
});

describe('отпечаток миграций — имя шаблона', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reflex-migrations-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function migration(name: string, sql: string): Promise<void> {
    await mkdir(join(dir, name), { recursive: true });
    await writeFile(join(dir, name, 'migration.sql'), sql);
  }

  it('меняется при правке migration.sql и при новой миграции', async () => {
    await migration('20260101000000_init', 'CREATE TABLE a (id int);\n');
    const initial = await migrationsFingerprint(dir);

    await migration('20260101000000_init', 'CREATE TABLE a (id bigint);\n');
    const edited = await migrationsFingerprint(dir);
    expect(edited).not.toBe(initial);

    await migration('20260102000000_next', 'CREATE TABLE b (id int);\n');
    expect(await migrationsFingerprint(dir)).not.toBe(edited);
  });

  it('не зависит от переводов строк: checkout на Windows даёт тот же шаблон', async () => {
    await rm(dir, { recursive: true, force: true });
    await migration('20260101000000_init', 'CREATE TABLE a (id int);\nCREATE TABLE b (id int);\n');
    const unix = await migrationsFingerprint(dir);

    await migration('20260101000000_init', 'CREATE TABLE a (id int);\r\nCREATE TABLE b (id int);\r\n');
    expect(await migrationsFingerprint(dir)).toBe(unix);
  });
});
