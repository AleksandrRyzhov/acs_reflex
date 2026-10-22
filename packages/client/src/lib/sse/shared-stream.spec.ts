import { describe, expect, test } from 'bun:test';
import { connectSharedStream, type EventSourceLike, type RecoveryScope, type SseStatus, type StreamHandlers } from './shared-stream';

/** Замок Web Locks в памяти: очередь ожидающих, освобождение — следующему. */
class FakeLocks {
  private held = false;
  private readonly queue: { callback: () => Promise<void>; signal: AbortSignal }[] = [];

  request(_name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<unknown> {
    this.queue.push({ callback, signal: options.signal });
    this.next();
    return Promise.resolve();
  }

  private next(): void {
    if (this.held) return;
    const entry = this.queue.shift();
    if (!entry) return;
    if (entry.signal.aborted) return this.next();
    this.held = true;
    void entry.callback().then(() => {
      this.held = false;
      this.next();
    });
  }
}

/** BroadcastChannel в памяти: сообщение получают все, кроме отправителя. */
class FakeBus {
  private readonly members = new Set<{ onmessage: ((event: MessageEvent) => void) | null }>();

  create = () => {
    const member = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage: (message: unknown) => {
        for (const other of this.members) {
          if (other !== member) other.onmessage?.({ data: message } as MessageEvent);
        }
      },
      close: () => this.members.delete(member),
    };
    this.members.add(member);
    return member;
  };
}

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, (event: MessageEvent<string>) => void>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, listener);
  }

  close(): void {
    this.closed = true;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emit(type: string, data: string, lastEventId = ''): void {
    this.listeners.get(type)?.({ data, lastEventId } as MessageEvent<string>);
  }
}

function recorder() {
  const frames: string[] = [];
  const statuses: SseStatus[] = [];
  const recoveries: { scope: RecoveryScope; notifyUser: boolean }[] = [];
  const handlers: StreamHandlers = {
    alive: () => undefined,
    status: (status) => statuses.push(status),
    frame: (type, raw) => frames.push(`${type}:${raw}`),
    recovered: (scope, notifyUser) => recoveries.push({ scope, notifyUser }),
    permissionsChanged: () => frames.push('permissionsChanged'),
  };
  return { handlers, frames, statuses, recoveries };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('один поток на браузер (шаг 199)', () => {
  test('вторая вкладка не открывает поток, а получает кадры ведущей', async () => {
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const sources: FakeSource[] = [];
    const open = (url: string) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    };
    const first = recorder();
    const second = recorder();
    const options = { userId: 'u1', eventTypes: ['persona.updated'], open, locks, createChannel: bus.create };

    connectSharedStream({ ...options, handlers: first.handlers });
    connectSharedStream({ ...options, handlers: second.handlers });
    await tick();

    expect(sources).toHaveLength(1);
    sources[0]!.emitOpen();
    sources[0]!.emit('persona.updated', '{"ids":{}}', '41');

    expect(first.frames).toEqual(['persona.updated:{"ids":{}}']);
    expect(second.frames).toEqual(['persona.updated:{"ids":{}}']);
    expect(second.statuses).toContain('open');
  });

  test('закрылась ведущая — следующая открывает поток с последним id и перечитывает транзитное молча', async () => {
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const sources: FakeSource[] = [];
    const open = (url: string) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    };
    const second = recorder();
    const options = { userId: 'u1', eventTypes: ['persona.updated'], open, locks, createChannel: bus.create };

    const closeFirst = connectSharedStream({ ...options, handlers: recorder().handlers });
    connectSharedStream({ ...options, handlers: second.handlers });
    await tick();
    sources[0]!.emitOpen();
    sources[0]!.emit('persona.updated', '{"ids":{}}', '41');

    closeFirst();
    await tick();

    expect(sources[0]!.closed).toBe(true);
    expect(sources).toHaveLength(2);
    expect(sources[1]!.url).toBe('/api/sse?lastEventId=41');
    sources[1]!.emitOpen();
    expect(second.recoveries).toEqual([{ scope: 'transient', notifyUser: false }]);
  });

  test('без Web Locks или BroadcastChannel каждая вкладка держит свой поток', () => {
    const sources: FakeSource[] = [];
    const open = (url: string) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    };
    const options = { userId: 'u1', eventTypes: [], open, locks: null, createChannel: null };

    connectSharedStream({ ...options, handlers: recorder().handlers });
    connectSharedStream({ ...options, handlers: recorder().handlers });

    expect(sources.map((source) => source.url)).toEqual(['/api/sse', '/api/sse']);
  });

  test('смена прав оператора доходит и до ведомой вкладки', async () => {
    const locks = new FakeLocks();
    const bus = new FakeBus();
    const sources: FakeSource[] = [];
    const open = (url: string) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    };
    const second = recorder();
    const options = { userId: 'u1', eventTypes: [], open, locks, createChannel: bus.create };
    connectSharedStream({ ...options, handlers: recorder().handlers });
    connectSharedStream({ ...options, handlers: second.handlers });
    await tick();

    sources[0]!.emitOpen();
    sources[0]!.emit('sse.permissionsChanged', '{}');

    expect(second.frames).toEqual(['permissionsChanged']);
  });

  test('sse.resyncRequired — перечитать всё и сказать оператору', async () => {
    const sources: FakeSource[] = [];
    const tab = recorder();
    connectSharedStream({
      userId: 'u1',
      eventTypes: [],
      open: (url) => {
        const source = new FakeSource(url);
        sources.push(source);
        return source;
      },
      locks: null,
      createChannel: null,
      handlers: tab.handlers,
    });

    sources[0]!.emitOpen();
    sources[0]!.emit('sse.resyncRequired', '{}');

    expect(tab.recoveries).toEqual([{ scope: 'all', notifyUser: true }]);
  });
});
