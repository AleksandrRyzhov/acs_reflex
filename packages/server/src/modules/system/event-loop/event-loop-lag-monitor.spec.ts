import { afterEach, describe, expect, it } from 'bun:test';
import { EventLoopLagMonitor, type EventLoopLagSettings } from './event-loop-lag-monitor';

/**
 * Монитор задержки цикла событий (шаг 252) — на живой гистограмме Bun: окна по
 * 100 мс вместо 10 с, цикл занимается синхронным ожиданием.
 */
const SETTINGS: EventLoopLagSettings = { resolutionMs: 5, windowMs: 100, windows: 3 };

const monitors: EventLoopLagMonitor[] = [];

function start(settings: EventLoopLagSettings = SETTINGS): EventLoopLagMonitor {
  const monitor = new EventLoopLagMonitor(settings);
  monitor.onModuleInit();
  monitors.push(monitor);
  return monitor;
}

/** Занять цикл: ни один таймер не сработает, пока идёт ожидание. */
function block(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // ждём
  }
}

afterEach(() => {
  for (const monitor of monitors.splice(0)) monitor.onModuleDestroy();
});

describe('EventLoopLagMonitor', () => {
  it('до первого окна — null', () => {
    expect(start().current()).toBeNull();
  });

  it('занятый на 150 мс цикл виден в maxMs', async () => {
    const monitor = start();
    await Bun.sleep(20);
    block(150);
    await Bun.sleep(SETTINGS.windowMs * 2);

    const lag = monitor.current();
    expect(lag).not.toBeNull();
    expect(lag!.maxMs).toBeGreaterThanOrEqual(120);
    expect(lag!.p99Ms).toBeLessThanOrEqual(lag!.maxMs);
  });

  it('старше windows окон забывается', async () => {
    const monitor = start();
    await Bun.sleep(20);
    block(150);
    await Bun.sleep(SETTINGS.windowMs * 2);
    expect(monitor.current()!.maxMs).toBeGreaterThanOrEqual(120);

    // Окно с блокировкой вытесняют спокойные: их больше, чем хранится.
    await Bun.sleep(SETTINGS.windowMs * (SETTINGS.windows + 2));
    expect(monitor.current()!.maxMs).toBeLessThan(120);
  });

  it('остановка модуля выключает таймер и гистограмму', async () => {
    const monitor = start();
    await Bun.sleep(SETTINGS.windowMs * 2);
    const before = monitor.current();
    expect(before).not.toBeNull();

    monitor.onModuleDestroy();
    block(150);
    await Bun.sleep(SETTINGS.windowMs * 2);
    expect(monitor.current()).toEqual(before);
  });
});
