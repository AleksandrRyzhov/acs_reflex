import { describe, expect, it } from 'bun:test';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OutboxDispatcher } from './outbox.dispatcher';
import { SseHub } from './sse.hub';

/**
 * Stopping the dispatcher mid-batch. Unit, on a fake Prisma whose query we
 * release by hand: the real race (e2e `deadlock detected`, the schema dropped
 * while a batch still read `events`) is timing-dependent and cannot be
 * reproduced reliably on a real database.
 */
describe('OutboxDispatcher: остановка', () => {
  function setup() {
    let release!: () => void;
    const queries: string[] = [];
    const prisma = {
      eventOutbox: {
        findMany: (): Promise<unknown[]> => {
          queries.push('eventOutbox.findMany');
          return new Promise((resolve) => {
            release = () => resolve([]);
          });
        },
      },
    };
    const dispatcher = new OutboxDispatcher(prisma as never, new SseHub(), new DomainEventsService(), 3_600_000, 3_600_000);
    dispatcher.onModuleInit();
    return { dispatcher, queries, release: () => release() };
  }

  it('onModuleDestroy ждёт пачку, начатую до остановки', async () => {
    const { dispatcher, release } = setup();
    dispatcher.poke();

    let destroyed = false;
    const destroying = dispatcher.onModuleDestroy().then(() => {
      destroyed = true;
    });
    await Bun.sleep(10);
    expect(destroyed).toBe(false);

    release();
    await destroying;
    expect(destroyed).toBe(true);
  });

  it('повторный проход, запрошенный во время пачки, после остановки не начинается', async () => {
    const { dispatcher, queries, release } = setup();
    dispatcher.poke();
    dispatcher.poke(); // pending — пришло, пока пачка обрабатывалась

    const destroying = dispatcher.onModuleDestroy();
    release();
    await destroying;
    await Bun.sleep(10);

    expect(queries).toEqual(['eventOutbox.findMany']);
  });

  it('poke() и cleanup() после остановки не ходят в базу', async () => {
    const { dispatcher, queries } = setup();
    await dispatcher.onModuleDestroy();

    dispatcher.poke();
    await dispatcher.cleanup();

    expect(queries).toEqual([]);
  });
});
