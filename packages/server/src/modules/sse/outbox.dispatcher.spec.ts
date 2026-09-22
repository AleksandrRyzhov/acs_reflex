import { afterAll, afterEach, beforeAll, describe, expect, it, mock } from 'bun:test';
import { expandPermissions } from '@reflex/shared';
import type { Response } from 'express';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AuditWriter } from '../audit/audit.writer';
import { OutboxDispatcher } from './outbox.dispatcher';
import { SseHub, type SseConnection } from './sse.hub';

/**
 * Integration: реальная БД (event_outbox, events), таймер диспетчера
 * подменён на управляемый вручную poke() — тесты не должны зависеть
 * от реального интервала 500 мс.
 */
describe('OutboxDispatcher', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let audit: AuditWriter;
  let domainEvents: DomainEventsService;

  beforeAll(async () => {
    database = await createIsolatedPrisma('outbox-dispatcher');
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

  function createDispatcher(hub: SseHub): OutboxDispatcher {
    domainEvents = new DomainEventsService();
    // pollIntervalMs огромный и не используется напрямую: тесты вызывают
    // poke() руками, а не ждут тик таймера, но onModuleInit всё равно
    // должен быть вызван, чтобы включить подписку на user.permissionsChanged.
    const dispatcher = new OutboxDispatcher(prisma as never, hub, domainEvents, 3_600_000);
    dispatcher.onModuleInit();
    return dispatcher;
  }

  function fakeConnection(overrides: Partial<SseConnection> = {}): SseConnection {
    return {
      id: overrides.id ?? crypto.randomUUID(),
      userId: overrides.userId ?? 'user-1',
      permissions: overrides.permissions ?? new Set(),
      response: overrides.response ?? ({ write: mock(() => true), end: mock(() => undefined) } as unknown as Response),
      connectedAt: overrides.connectedAt ?? new Date(),
    };
  }

  /** Ждёт условие — poke() асинхронный (run() внутри — Promise), poll — событийный цикл. */
  async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 2000): Promise<void> {
    const start = Date.now();
    while (!(await predicate())) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('waitUntil: условие не выполнилось за отведённое время');
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  it('событие, записанное AuditWriter, доезжает до подключённого клиента', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock((_chunk: string) => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, {
        type: 'user.created',
        actor: null,
        params: { login: 'operator' },
      });
      return { result: undefined };
    });

    await waitUntil(() => write.mock.calls.length > 0);
    expect(write.mock.calls[0]?.[0]).toContain('event: user.created');

    dispatcher.onModuleDestroy();
  });

  it('оператор без users.view не получает user.created, а суперадмин (все права) получает', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const withoutPermission = mock(() => true);
    const withPermission = mock(() => true);
    hub.register(fakeConnection({ userId: 'operator', permissions: new Set(), response: { write: withoutPermission } as unknown as Response }));
    hub.register(
      fakeConnection({
        userId: 'admin',
        permissions: expandPermissions(['users.view']),
        response: { write: withPermission } as unknown as Response,
      }),
    );

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'operator' } });
      return { result: undefined };
    });

    await waitUntil(() => withPermission.mock.calls.length > 0);
    expect(withoutPermission).not.toHaveBeenCalled();

    dispatcher.onModuleDestroy();
  });

  it('событие уходит быстрее интервала таймера благодаря poke()', async () => {
    const hub = new SseHub();
    // Интервал таймера намеренно огромный — если бы доставка зависела
    // только от него, тест истёк бы по таймауту раньше первого тика.
    domainEvents = new DomainEventsService();
    const dispatcher = new OutboxDispatcher(prisma as never, hub, domainEvents, 3_600_000);
    dispatcher.onModuleInit();
    const write = mock(() => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));

    const startedAt = Date.now();
    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });

    await waitUntil(() => write.mock.calls.length > 0, 500);
    expect(Date.now() - startedAt).toBeLessThan(500);

    dispatcher.onModuleDestroy();
  });

  it('poke() во время обработки не приводит к двойной рассылке', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock(() => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });
    // Второй poke() сразу же — пока первая пачка ещё может обрабатываться.
    dispatcher.poke();

    await waitUntil(() => write.mock.calls.length > 0);
    // Даём время на возможный повторный проход по той же (уже пустой) очереди.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(write).toHaveBeenCalledTimes(1);

    dispatcher.onModuleDestroy();
  });

  it('отправленные записи удаляются из outbox', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']) }));

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });

    await waitUntil(async () => (await prisma.eventOutbox.count()) === 0);
    expect(await prisma.eventOutbox.count()).toBe(0);

    dispatcher.onModuleDestroy();
  });

  it('при отсутствии подключений очередь не растёт', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });

    await waitUntil(async () => (await prisma.eventOutbox.count()) === 0);
    expect(await prisma.eventOutbox.count()).toBe(0);

    dispatcher.onModuleDestroy();
  });

  it('откат транзакции не доставляет ничего', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock(() => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));

    await expect(async () => {
      await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
        await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
        throw new Error('имитация отката бизнес-операции');
      });
    }).toThrow();

    // Даём диспетчеру шанс сработать (poke() не вызывался — транзакция
    // откатилась раньше withDomainEvents), чтобы убедиться, что и правда нечего слать.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).not.toHaveBeenCalled();
    expect(await prisma.eventOutbox.count()).toBe(0);

    dispatcher.onModuleDestroy();
  });

  it('отзыв прав (user.permissionsChanged) разрывает соединения пользователя без переподключения', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const end = mock(() => undefined);
    const connection = fakeConnection({
      userId: 'operator-1',
      permissions: expandPermissions(['users.view']),
      response: { write: mock(() => true), end } as unknown as Response,
    });
    hub.register(connection);
    expect(hub.count()).toBe(1);

    domainEvents.emit('user.permissionsChanged', { userId: 'operator-1' });

    expect(end).toHaveBeenCalledTimes(1);
    expect(hub.count()).toBe(0);

    dispatcher.onModuleDestroy();
  });

  it('отзыв прав другого пользователя не трогает чужие соединения', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const end = mock(() => undefined);
    hub.register(
      fakeConnection({ userId: 'operator-2', response: { write: mock(() => true), end } as unknown as Response }),
    );

    domainEvents.emit('user.permissionsChanged', { userId: 'someone-else' });

    expect(end).not.toHaveBeenCalled();
    expect(hub.count()).toBe(1);

    dispatcher.onModuleDestroy();
  });
});
