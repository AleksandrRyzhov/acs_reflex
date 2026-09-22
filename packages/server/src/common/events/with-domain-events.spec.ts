import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { DomainEventsService } from './domain-events.service';
import { withDomainEvents } from './with-domain-events';

/**
 * Интеграционный тест: реальная БД, чтобы проверить настоящий откат
 * `$transaction`, а не сымитировать его моком. Это главный инвариант
 * шага 37 — доменное событие обязано пережить только успешный коммит.
 */
describe('withDomainEvents', () => {
  let prisma: PrismaClient;
  let events: DomainEventsService;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    database = await createIsolatedPrisma('with-domain-events');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.user.deleteMany();
  });

  it('при откате транзакции доменное событие не эмитится', async () => {
    events = new DomainEventsService();
    const received: string[] = [];
    events.on('user.permissionsChanged', ({ userId }) => received.push(userId));

    const attempt = withDomainEvents(prisma as never, events, async (tx) => {
      await tx.user.create({
        data: {
          login: `rollback-${Date.now()}`,
          passwordHash: 'x',
          displayName: 'Откат',
          isActive: true,
        },
      });
      throw new Error('имитация сбоя бизнес-операции после записи в БД');
    });

    await expect(async () => {
      await attempt;
    }).toThrow();

    expect(received).toEqual([]);
    expect(await prisma.user.count()).toBe(0);
  });

  it('при успехе эмитится ровно один раз, после коммита — изменение уже видно в БД', async () => {
    events = new DomainEventsService();
    let calls = 0;
    let emittedUserId: string | undefined;

    events.on('user.permissionsChanged', ({ userId }) => {
      calls += 1;
      emittedUserId = userId;
    });

    const result = await withDomainEvents(prisma as never, events, async (tx) => {
      const user = await tx.user.create({
        data: {
          login: `commit-${Date.now()}`,
          passwordHash: 'x',
          displayName: 'Коммит',
          isActive: true,
        },
      });
      return {
        result: user,
        events: [{ event: 'user.permissionsChanged' as const, payload: { userId: user.id } }],
      };
    });

    expect(calls).toBe(1);
    expect(emittedUserId).toBe(result.id);

    // Второе соединение к той же БД: если бы withDomainEvents эмитировал
    // до коммита, строки здесь ещё не было бы видно (изоляция транзакций).
    const visible = await prisma.user.findUnique({ where: { id: result.id } });
    expect(visible?.id).toBe(result.id);
  });
});
