import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { DomainEventsService } from './domain-events.service';
import type { OutboxPoker } from './outbox-poker';
import { withDomainEvents } from './with-domain-events';
import { expectRejects } from '../../testing/expect-rejects';

function fakeOutbox(): OutboxPoker & { calls: number } {
  return {
    calls: 0,
    poke() {
      this.calls += 1;
    },
  };
}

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
    const outbox = fakeOutbox();

    const attempt = withDomainEvents(prisma as never, events, outbox, async (tx) => {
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

    await expectRejects(async () => {
      await attempt;
    });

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
    const outbox = fakeOutbox();

    const result = await withDomainEvents(prisma as never, events, outbox, async (tx) => {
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

  it('poke() вызывается после успешного коммита', async () => {
    events = new DomainEventsService();
    const outbox = fakeOutbox();

    await withDomainEvents(prisma as never, events, outbox, async (tx) => {
      await tx.user.create({
        data: {
          login: `poke-commit-${Date.now()}`,
          passwordHash: 'x',
          displayName: 'Пробуждение',
          isActive: true,
        },
      });
      return { result: undefined };
    });

    expect(outbox.calls).toBe(1);
  });

  it('poke() не вызывается при откате транзакции', async () => {
    events = new DomainEventsService();
    const outbox = fakeOutbox();

    await expectRejects(async () => {
      await withDomainEvents(prisma as never, events, outbox, async () => {
        throw new Error('имитация сбоя бизнес-операции');
      });
    });

    expect(outbox.calls).toBe(0);
  });

  it('poke() вызывается безусловно, даже без доменных событий', async () => {
    events = new DomainEventsService();
    const outbox = fakeOutbox();

    await withDomainEvents(prisma as never, events, outbox, async (tx) => {
      await tx.user.create({
        data: {
          login: `poke-no-events-${Date.now()}`,
          passwordHash: 'x',
          displayName: 'Без доменных событий',
          isActive: true,
        },
      });
      return { result: undefined };
    });

    expect(outbox.calls).toBe(1);
  });
});
