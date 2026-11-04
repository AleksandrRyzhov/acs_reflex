import { describe, expect, it } from 'bun:test';
import { RtpPortPool } from './rtp-ports';

async function until(condition: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(10);
  }
}

describe('rtp-ports', () => {
  it('эфемерные порты занимаются и возвращаются после закрытия', async () => {
    const pool = new RtpPortPool({ ephemeral: true });
    const reservation = pool.reserve();
    expect(reservation).not.toBeNull();
    expect(pool.inUse).toBe(2);
    await reservation!.bind('127.0.0.1');
    expect(reservation!.audioBound).toBeGreaterThan(0);
    expect(reservation!.videoBound).toBeGreaterThan(0);
    expect(reservation!.audioBound).not.toBe(reservation!.videoBound);
    reservation!.release();
    await until(() => pool.inUse === 0);
  });

  it('диапазон из двух портов: третий резерв пуст, после закрытия снова можно', async () => {
    const range = await freeRange();
    const pool = new RtpPortPool({ ephemeral: false, first: range.first, last: range.last });
    const first = pool.reserve()!;
    expect(pool.reserve()).toBeNull();
    expect(pool.inUse).toBe(2);
    await first.bind('127.0.0.1');
    expect(first.audioBound).toBe(range.first);
    first.release();
    await until(() => pool.inUse === 0);
    const again = pool.reserve();
    expect(again).not.toBeNull();
    again!.release();
    await until(() => pool.inUse === 0);
    pool.close();
  });
});

async function freeRange(): Promise<{ first: number; last: number }> {
  const { createSocket } = await import('node:dgram');
  for (let start = 52000; start <= 60000; start += 2) {
    const sockets = [createSocket('udp4'), createSocket('udp4')];
    try {
      await Promise.all(
        sockets.map(
          (socket, index) =>
            new Promise<void>((resolve, reject) => {
              socket.once('error', reject);
              socket.bind(start + index, '127.0.0.1', () => resolve());
            }),
        ),
      );
      await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
      return { first: start, last: start + 1 };
    } catch {
      await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
    }
  }
  throw new Error('no free UDP range');
}
