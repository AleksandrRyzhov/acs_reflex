import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Закрепляет результат GATE-шага 4: Prisma работает на Bun с PostgreSQL 18.
 *
 * Тест требует поднятой БД: docker compose -f docker-compose.test.yml up -d --wait
 */
describe('GATE: Prisma на Bun + PostgreSQL 18', () => {
  let database: E2eDatabase;
  let prisma: PrismaClient;

  beforeAll(async () => {
    // Своя база файла, а не DATABASE_URL: тест пишет строки, им не место в базе разработки.
    database = await createE2eDatabase('prisma-gate');
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.databaseUrl }) });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await database?.drop();
  });

  it('подключается и выполняет запрос', async () => {
    const rows = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1::int AS ok`;
    expect(rows[0]?.ok).toBe(1);
  });

  it('работает с PostgreSQL 18', async () => {
    const rows = await prisma.$queryRaw<
      Array<{ version: string }>
    >`SELECT current_setting('server_version') AS version`;
    expect(rows[0]?.version).toStartWith('18');
  });

  it('выполняет CRUD через сгенерированный клиент', async () => {
    const name = `gate-probe-${Date.now()}`;

    const created = await prisma.position.create({ data: { name } });
    expect(created.id).toBeString();
    expect(created.name).toBe(name);
    // @default(uuid()) @db.Uuid — проверяем, что это настоящий UUID
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);

    const found = await prisma.position.findUnique({ where: { name } });
    expect(found?.id).toBe(created.id);

    await prisma.position.delete({ where: { id: created.id } });
    expect(await prisma.position.findUnique({ where: { name } })).toBeNull();
  });

  it('откатывает транзакцию при ошибке', async () => {
    const name = `gate-tx-${Date.now()}`;

    const attempt = prisma.$transaction(async (tx) => {
      await tx.position.create({ data: { name } });
      throw new Error('rollback me');
    });

    await expect(attempt).rejects.toThrow('rollback me');

    // Ключевой инвариант: AuditWriter пишет событие в транзакции
    // бизнес-операции, поэтому откат обязан убирать и то, и другое.
    expect(await prisma.position.findUnique({ where: { name } })).toBeNull();
  });

  it('соблюдает уникальность имени должности', async () => {
    const name = `gate-unique-${Date.now()}`;
    const created = await prisma.position.create({ data: { name } });

    // Prisma возвращает PrismaPromise (thenable), а не настоящий Promise,
    // поэтому bun:test не принимает его в .rejects напрямую.
    // Оборачиваем в async-функцию — так работает в любом случае.
    await expectRejects(async () => {
      await prisma.position.create({ data: { name } });
    });

    await prisma.position.delete({ where: { id: created.id } });
  });
});
