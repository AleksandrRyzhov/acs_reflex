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
import { expectRejects } from '../../testing/expect-rejects';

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
    // pollIntervalMs и cleanupIntervalMs огромные и не используются
    // напрямую: тесты вызывают poke()/cleanup() руками, а не ждут тик
    // таймера, но onModuleInit всё равно должен быть вызван, чтобы
    // включить подписку на user.permissionsChanged.
    const dispatcher = new OutboxDispatcher(prisma as never, hub, domainEvents, 3_600_000, 3_600_000);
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
      minBroadcastId: overrides.minBroadcastId ?? 0n,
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

  /** Событие в отдельной транзакции, закоммиченной сразу. */
  async function writeCommitted(dispatcher: OutboxDispatcher, login: string): Promise<void> {
    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login } });
      return { result: undefined };
    });
  }

  /**
   * Транзакция, которая записала событие (номер outbox уже выдан) и не
   * коммитится, пока не вызван `commit()` — длинная бизнес-операция рядом с
   * короткой.
   */
  async function startSlowWrite(dispatcher: OutboxDispatcher, login: string): Promise<{ commit: () => Promise<void> }> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let wrote!: () => void;
    const written = new Promise<void>((resolve) => {
      wrote = resolve;
    });
    const transaction = withDomainEvents(
      prisma as never,
      domainEvents,
      dispatcher,
      async (tx) => {
        await audit.write(tx, { type: 'user.created', actor: null, params: { login } });
        wrote();
        await gate;
        return { result: undefined };
      },
      { timeout: 10_000 },
    );
    await written;
    return {
      commit: async () => {
        release();
        await transaction;
      },
    };
  }

  /** id записей outbox из кадров, ушедших в соединение, по порядку отправки. */
  function sentIds(write: { mock: { calls: unknown[][] } }): bigint[] {
    return write.mock.calls.map(([chunk]) => BigInt(/^id: (\d+)$/m.exec(String(chunk))![1]!));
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
    const dispatcher = new OutboxDispatcher(prisma as never, hub, domainEvents, 3_600_000, 3_600_000);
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

  it('отправленные записи не удаляются сразу — остаются источником догона по Last-Event-ID', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock(() => true);
    hub.register(
      fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }),
    );

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });

    await waitUntil(() => write.mock.calls.length > 0);
    expect(await prisma.eventOutbox.count()).toBe(1);

    dispatcher.onModuleDestroy();
  });

  it('cleanup удаляет только записи старше срока удержания', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'stale' } });
      return { result: undefined };
    });
    await waitUntil(async () => (await prisma.eventOutbox.count()) === 1);

    // Искусственно состариваем запись — реальный SSE_OUTBOX_RETENTION_MS (минуты) тест ждать не должен.
    await prisma.eventOutbox.updateMany({ data: { createdAt: new Date(Date.now() - 10 * 60_000) } });

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'fresh' } });
      return { result: undefined };
    });
    await waitUntil(async () => (await prisma.eventOutbox.count()) === 2);

    await dispatcher.cleanup();

    expect(await prisma.eventOutbox.count()).toBe(1);

    dispatcher.onModuleDestroy();
  });

  it('при отсутствии подключений очередь остаётся (не растёт сверх записанного) до cleanup', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);

    await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
      await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
      return { result: undefined };
    });

    // poke() без подключений — рассылка no-op, но запись остаётся в outbox
    // до cleanup(), а не растёт бесконечно: второй проход ничего не добавляет.
    dispatcher.poke();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await prisma.eventOutbox.count()).toBe(1);

    dispatcher.onModuleDestroy();
  });

  it('откат транзакции не доставляет ничего', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock(() => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));

    await expectRejects(async () => {
      await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
        await audit.write(tx, { type: 'user.created', actor: null, params: { login: 'x' } });
        throw new Error('имитация отката бизнес-операции');
      });
    });

    // Даём диспетчеру шанс сработать (poke() не вызывался — транзакция
    // откатилась раньше withDomainEvents), чтобы убедиться, что и правда нечего слать.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).not.toHaveBeenCalled();
    expect(await prisma.eventOutbox.count()).toBe(0);

    dispatcher.onModuleDestroy();
  });

  it('запись, закоммиченная позже соседней с бо́льшим id, доезжает — курсор её не теряет', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const write = mock((_chunk: string) => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write } as unknown as Response }));
    // Курсор уже стоит: первый проход процесса пропусков не отмечает.
    await writeCommitted(dispatcher, 'before');
    await waitUntil(() => write.mock.calls.length === 1);

    const slow = await startSlowWrite(dispatcher, 'slow');
    await writeCommitted(dispatcher, 'fast');
    await waitUntil(() => write.mock.calls.length === 2);

    await slow.commit();
    await waitUntil(() => write.mock.calls.length === 3);

    const [, fastId, slowId] = sentIds(write);
    expect(slowId!).toBeLessThan(fastId!);

    dispatcher.onModuleDestroy();
  });

  it('опоздавшая запись обходит порог догона соединения (minBroadcastId)', async () => {
    const hub = new SseHub();
    const dispatcher = createDispatcher(hub);
    const observer = mock((_chunk: string) => true);
    hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write: observer } as unknown as Response }));
    await writeCommitted(dispatcher, 'before');
    await waitUntil(() => observer.mock.calls.length === 1);

    const slow = await startSlowWrite(dispatcher, 'slow');
    await writeCommitted(dispatcher, 'fast');
    await waitUntil(() => observer.mock.calls.length === 2);
    const [, fastId] = sentIds(observer);

    // Переподключился после «fast»: догон дошёл до неё, «slow» ещё не было.
    const reconnected = mock((_chunk: string) => true);
    hub.register(
      fakeConnection({
        permissions: expandPermissions(['users.view']),
        response: { write: reconnected } as unknown as Response,
        minBroadcastId: fastId!,
      }),
    );

    await slow.commit();
    await waitUntil(() => reconnected.mock.calls.length === 1);
    expect(sentIds(reconnected)[0]!).toBeLessThan(fastId!);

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

  describe('replay (шаг 40)', () => {
    /** Пишет N событий подряд через AuditWriter и возвращает их outbox-id по порядку. */
    async function writeEvents(dispatcher: OutboxDispatcher, count: number, login = 'x'): Promise<bigint[]> {
      const ids: bigint[] = [];
      for (let i = 0; i < count; i += 1) {
        await withDomainEvents(prisma as never, domainEvents, dispatcher, async (tx) => {
          await audit.write(tx, { type: 'user.created', actor: null, params: { login: `${login}-${i}` } });
          return { result: undefined };
        });
      }
      const rows = await prisma.eventOutbox.findMany({ orderBy: { id: 'asc' }, select: { id: true } });
      for (const row of rows) ids.push(row.id);
      return ids;
    }

    it('переподключившийся клиент получает пропущенные события в правильном порядке', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const ids = await writeEvents(dispatcher, 3);

      const result = await dispatcher.replay(ids[0]!, expandPermissions(['users.view']));

      expect(result.kind).toBe('ok');
      if (result.kind === 'ok') {
        expect(result.messages.map((m) => m.id)).toEqual([ids[1]!.toString(), ids[2]!.toString()]);
      }

      dispatcher.onModuleDestroy();
    });

    it('события, на которые нет прав, не попадают в догон', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const ids = await writeEvents(dispatcher, 1);

      const result = await dispatcher.replay(ids[0]! - 1n, new Set());

      expect(result.kind).toBe('ok');
      if (result.kind === 'ok') expect(result.messages).toEqual([]);

      dispatcher.onModuleDestroy();
    });

    it('при превышении лимита приходит resyncRequired, а не сотни событий', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const ids = await writeEvents(dispatcher, 501);

      const result = await dispatcher.replay(ids[0]! - 1n, expandPermissions(['users.view']));

      expect(result.kind).toBe('resyncRequired');

      dispatcher.onModuleDestroy();
    }, 20_000);

    it('Last-Event-ID из будущего (никогда не выданный) даёт resyncRequired', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const ids = await writeEvents(dispatcher, 1);

      const result = await dispatcher.replay(ids[0]! + 1000n, expandPermissions(['users.view']));

      expect(result.kind).toBe('resyncRequired');

      dispatcher.onModuleDestroy();
    });

    it('Last-Event-ID старше вычищенной cleanup() истории даёт resyncRequired', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      // Клиент видел первую запись, но не вторую — обе потом вычищены
      // разом. lastPurgedId после cleanup() указывает на вторую (id[1]),
      // а клиент называет первую (id[0] < id[1]) — то самое "часть
      // истории между его позицией и текущим состоянием ушла безвозвратно".
      const ids = await writeEvents(dispatcher, 2);
      await prisma.eventOutbox.updateMany({ data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      await dispatcher.cleanup();
      expect(await prisma.eventOutbox.count()).toBe(0);

      const result = await dispatcher.replay(ids[0]!, expandPermissions(['users.view']));

      expect(result.kind).toBe('resyncRequired');

      dispatcher.onModuleDestroy();
    });

    it('Last-Event-ID ровно на границе вычищенного остаётся валидным (ничего не потеряно)', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const staleIds = await writeEvents(dispatcher, 1, 'stale');
      await prisma.eventOutbox.updateMany({ data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      await dispatcher.cleanup();

      const freshIds = await writeEvents(dispatcher, 1, 'fresh');

      const result = await dispatcher.replay(staleIds[0]!, expandPermissions(['users.view']));

      expect(result.kind).toBe('ok');
      if (result.kind === 'ok') expect(result.messages.map((m) => m.id)).toEqual([freshIds[0]!.toString()]);

      dispatcher.onModuleDestroy();
    });

    it('догон отдаёт запись, разосланную с опозданием, даже с id меньше Last-Event-ID', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const observer = mock((_chunk: string) => true);
      hub.register(fakeConnection({ permissions: expandPermissions(['users.view']), response: { write: observer } as unknown as Response }));
      await writeCommitted(dispatcher, 'before');
      await waitUntil(() => observer.mock.calls.length === 1);

      const slow = await startSlowWrite(dispatcher, 'slow');
      await writeCommitted(dispatcher, 'fast');
      await waitUntil(() => observer.mock.calls.length === 2);
      const [, fastId] = sentIds(observer);

      // Клиент получил «fast» и отключился; «slow» закоммичена без него.
      await slow.commit();
      await waitUntil(() => observer.mock.calls.length === 3);
      const slowId = sentIds(observer)[2]!;

      const result = await dispatcher.replay(fastId!, expandPermissions(['users.view']));
      expect(result.kind).toBe('ok');
      if (result.kind !== 'ok') return;
      expect(result.messages.map((message) => BigInt(message.id))).toEqual([slowId]);

      dispatcher.onModuleDestroy();
    });

    it('без пропущенных событий возвращает пустой список, а не resyncRequired', async () => {
      const hub = new SseHub();
      const dispatcher = createDispatcher(hub);
      const ids = await writeEvents(dispatcher, 1);

      const result = await dispatcher.replay(ids[0]!, expandPermissions(['users.view']));

      expect(result.kind).toBe('ok');
      if (result.kind === 'ok') expect(result.messages).toEqual([]);

      dispatcher.onModuleDestroy();
    });
  });
});
