import { describe, expect, it } from 'bun:test';
import { installGracefulShutdown, type ShutdownSignal } from './graceful-shutdown';

/** Сигналы и выход — без настоящего процесса: обработчики собираются в Map, коды — в массив. */
function harness(close: () => Promise<void>, deadlineMs = 1_000) {
  const handlers = new Map<ShutdownSignal, () => void>();
  const exits: number[] = [];
  const lines: string[] = [];
  const logger = {
    log: (message: string) => lines.push(`log ${message}`),
    warn: (message: string) => lines.push(`warn ${message}`),
    error: (message: string) => lines.push(`error ${message}`),
  };
  installGracefulShutdown({
    close,
    logger,
    deadlineMs,
    onSignal: (signal, handler) => handlers.set(signal, handler),
    exit: (code) => exits.push(code),
  });
  return { send: (signal: ShutdownSignal) => handlers.get(signal)!(), exits, lines, handlers };
}

/** Даёт отработать уже разрешённым промисам. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('installGracefulShutdown', () => {
  it('слушает SIGTERM и SIGINT', () => {
    const { handlers } = harness(async () => {});
    expect([...handlers.keys()].sort()).toEqual(['SIGINT', 'SIGTERM']);
  });

  it('SIGINT: сначала аккуратная остановка, потом выход с кодом 0', async () => {
    const order: string[] = [];
    const h = harness(async () => {
      order.push('close');
    });

    h.send('SIGINT');
    expect(h.exits).toEqual([]); // не выходит, пока close() не закончил
    await flush();

    expect(order).toEqual(['close']);
    expect(h.exits).toEqual([0]);
    expect(h.lines).toEqual(['log Получен SIGINT: остановка', 'log Сервер остановлен']);
  });

  it('SIGTERM — тот же путь', async () => {
    const h = harness(async () => {});
    h.send('SIGTERM');
    await flush();
    expect(h.exits).toEqual([0]);
  });

  it('повторный сигнал во время остановки — немедленный выход 128 + номер сигнала', () => {
    const h = harness(() => new Promise(() => {}));
    h.send('SIGINT');
    h.send('SIGINT');
    expect(h.exits).toEqual([130]);

    const t = harness(() => new Promise(() => {}));
    t.send('SIGTERM');
    t.send('SIGTERM');
    expect(t.exits).toEqual([143]);
  });

  it('зависшая остановка — выход с кодом 1 по дедлайну', async () => {
    const h = harness(() => new Promise(() => {}), 20);
    h.send('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.exits).toEqual([1]);
    expect(h.lines.at(-1)).toContain('не уложилась в 20 мс');
  });

  it('ошибка остановки — выход с кодом 1', async () => {
    const h = harness(async () => {
      throw new Error('boom');
    });
    h.send('SIGINT');
    await flush();
    expect(h.exits).toEqual([1]);
    expect(h.lines.at(-1)).toContain('boom');
  });

  it('успевшая остановка не выходит второй раз по дедлайну', async () => {
    const h = harness(async () => {}, 20);
    h.send('SIGINT');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.exits).toEqual([0]);
  });
});
