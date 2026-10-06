import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AuditWriter } from './audit.writer';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяется
 * именно инвариант «событие живёт в транзакции бизнес-операции»,
 * который на моке Prisma был бы неотличим от простого вызова create().
 */
describe('AuditWriter', () => {
  let prisma: PrismaClient;
  let audit: AuditWriter;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    database = await createIsolatedPrisma('audit-writer');
    prisma = database.prisma;
    audit = new AuditWriter();
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.user.deleteMany();
  });

  async function createUser(overrides: Partial<User> = {}): Promise<User> {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: 'not-used-in-this-test',
        displayName: 'Тестовый оператор',
        isActive: true,
        ...overrides,
      },
    });
  }

  it('откат транзакции откатывает и событие', async () => {
    const actor = await createUser();

    const attempt = prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'user.created',
        actor,
        target: { user: { id: actor.id, login: actor.login } },
        params: { login: actor.login },
      });
      throw new Error('имитация сбоя бизнес-операции после записи аудита');
    });

    await expectRejects(async () => {
      await attempt;
    });

    expect(await prisma.event.count()).toBe(0);
    expect(await prisma.eventOutbox.count()).toBe(0);
  });

  it('успешная операция даёт ровно одну строку в events и одну в event_outbox', async () => {
    const actor = await createUser();

    await prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'user.created',
        actor,
        target: { user: { id: actor.id, login: actor.login } },
        params: { login: actor.login },
      });
    });

    expect(await prisma.event.count()).toBe(1);
    expect(await prisma.eventOutbox.count()).toBe(1);

    const event = await prisma.event.findFirstOrThrow();
    const outboxRow = await prisma.eventOutbox.findFirstOrThrow();
    expect(outboxRow.eventId).toBe(event.id);
    expect(outboxRow.type).toBe('user.created');
    expect(event.summary).toBe(`Создан пользователь ${actor.login}`);
  });

  it('снапшоты заполнены и читаются после удаления сущности', async () => {
    const actor = await createUser();
    const target = await createUser({ login: `target-${Date.now()}` });

    await prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'user.deleted',
        actor,
        target: { user: { id: target.id, login: target.login } },
        params: { login: target.login },
      });
    });

    await prisma.user.delete({ where: { id: target.id } });

    const event = await prisma.event.findFirstOrThrow();
    expect(event.summary).toBe(`Удалён пользователь ${target.login}`);
    expect(event.userLoginSnapshot).toBe(target.login);
    expect(event.actorNameSnapshot).toBe(actor.displayName);
    expect(event.actorLoginSnapshot).toBe(actor.login);
    // FK у журнала нет (ADR-0023, п. 6): ссылка остаётся, снапшот читаем и без записи.
    expect(event.userId).toBe(target.id);
  });

  it('системное событие без актора записывается со снапшотами актора пустыми', async () => {
    await prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'system.started',
        actor: null,
      });
    });

    const event = await prisma.event.findFirstOrThrow();
    expect(event.actorUserId).toBeNull();
    expect(event.actorNameSnapshot).toBeNull();
    expect(event.actorLoginSnapshot).toBeNull();
    expect(event.summary).toBe('Сервер запущен');
  });

  it('событие о должности пишется в универсальные entityType/entityId', async () => {
    const actor = await createUser();
    const positionId = crypto.randomUUID();

    await prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'position.created',
        actor,
        target: { position: { id: positionId, name: 'Охранник' } },
        params: { name: 'Охранник' },
      });
    });

    const event = await prisma.event.findFirstOrThrow();
    expect(event.entityType).toBe('position');
    expect(event.entityId).toBe(positionId);
  });

  it('событие о массовой операции содержит affectedCount и остаётся одной строкой', async () => {
    const actor = await createUser();

    await prisma.$transaction(async (tx) => {
      await audit.write(tx, {
        type: 'persona.bulkUpdated',
        actor,
        affectedCount: 42,
        params: { operation: 'Изменение срока доступа', count: 42 },
      });
    });

    expect(await prisma.event.count()).toBe(1);
    const event = await prisma.event.findFirstOrThrow();
    expect(event.affectedCount).toBe(42);
    expect(event.summary).toBe('Изменение срока доступа: изменено сотрудников — 42');
  });
});
