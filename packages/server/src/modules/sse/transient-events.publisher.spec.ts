import { afterEach, describe, expect, it } from 'bun:test';
import type { TransientEventType } from '@reflex/shared';
import type { SseHub } from './sse.hub';
import { TransientEventsPublisher } from './transient-events.publisher';

/** Короткое окно — тест не ждёт секунду; порядок событий тот же. */
const WINDOW_MS = 40;

type Frame = { type: TransientEventType; data: Readonly<Record<string, string>> };

function createPublisher(): { publisher: TransientEventsPublisher; frames: Frame[] } {
  const frames: Frame[] = [];
  const hub = {
    broadcastTransient: (type: TransientEventType, data: Readonly<Record<string, string>>) => {
      frames.push({ type, data });
    },
  } as unknown as SseHub;
  const publisher = new TransientEventsPublisher(hub, WINDOW_MS);
  created.push(publisher);
  return { publisher, frames };
}

const created: TransientEventsPublisher[] = [];

afterEach(() => {
  for (const publisher of created.splice(0)) publisher.onModuleDestroy();
});

describe('TransientEventsPublisher', () => {
  it('intercom.callForMe адресован перечисленным и не идёт общим broadcast', () => {
    const frames: Array<{ type: string; ids: Readonly<Record<string, string>>; userIds: readonly string[] }> = [];
    const hub = {
      broadcastTransient: () => {
        throw new Error('broadcast');
      },
      sendTransientToUsers: (type: string, ids: Readonly<Record<string, string>>, userIds: readonly string[]) => {
        frames.push({ type, ids, userIds });
      },
    } as unknown as SseHub;
    const publisher = new TransientEventsPublisher(hub, WINDOW_MS);
    created.push(publisher);
    publisher.publish({ type: 'intercom.callForMe', callId: 'abc', userIds: ['u1', 'u2'] });
    expect(frames).toEqual([{ type: 'intercom.callForMe', ids: { callId: 'abc' }, userIds: ['u1', 'u2'] }]);
  });

  it('первый сигнал уходит сразу, без ожидания окна', () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });

    expect(frames).toEqual([{ type: 'device.statusChanged', data: { deviceId: 'd1' } }]);
  });

  it('сигналы внутри окна схлопываются в один кадр в конце окна — последнее изменение не теряется', async () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    expect(frames).toHaveLength(1);

    await Bun.sleep(WINDOW_MS * 2);
    expect(frames).toHaveLength(2);

    // Досланный кадр открыл новое окно, за ним — тишина: третьего кадра нет.
    await Bun.sleep(WINDOW_MS * 2);
    expect(frames).toHaveLength(2);
  });

  it('без сигналов внутри окна в его конце ничего не досылается', async () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.syncProgress', deviceId: 'd1' });
    await Bun.sleep(WINDOW_MS * 2);

    expect(frames).toHaveLength(1);
  });

  it('после окна следующий сигнал снова уходит сразу', async () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    await Bun.sleep(WINDOW_MS * 2);
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });

    expect(frames).toHaveLength(2);
  });

  it('статус и прогресс троттлятся по устройству: разные устройства друг друга не глушат', () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd2' });
    publisher.publish({ type: 'device.syncProgress', deviceId: 'd1' });

    expect(frames).toEqual([
      { type: 'device.statusChanged', data: { deviceId: 'd1' } },
      { type: 'device.statusChanged', data: { deviceId: 'd2' } },
      { type: 'device.syncProgress', data: { deviceId: 'd1' } },
    ]);
  });

  it('journal.appended — один ключ на всё: поток проходов даёт кадр раз в окно', async () => {
    const { publisher, frames } = createPublisher();

    for (let i = 0; i < 50; i += 1) publisher.publish({ type: 'journal.appended' });
    expect(frames).toEqual([{ type: 'journal.appended', data: {} }]);

    await Bun.sleep(WINDOW_MS * 2);
    expect(frames).toHaveLength(2);
  });

  it('после остановки ничего не шлёт и таймеров не держит', async () => {
    const { publisher, frames } = createPublisher();

    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd1' });
    publisher.onModuleDestroy();
    publisher.publish({ type: 'device.statusChanged', deviceId: 'd2' });
    await Bun.sleep(WINDOW_MS * 2);

    expect(frames).toHaveLength(1);
  });
});
