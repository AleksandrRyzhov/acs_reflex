import { describe, expect, it } from 'bun:test';
import type { EventLoopLag } from '@reflex/shared';
import { cpuUsagePercent, rate, SystemMetricsSampler } from './system-metrics.sampler';
import {
  isVirtualInterface,
  parseLinkSpeed,
  parseMeminfo,
  parseNetDev,
  parseThermalZone,
  type SystemMetricsSource,
} from './system-metrics.source';

const MEMINFO = `MemTotal:        3884200 kB
MemFree:          201000 kB
MemAvailable:    2884200 kB
Buffers:           12000 kB
SwapTotal:       1048576 kB
SwapFree:         524288 kB
`;

const NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo:  5000      50    0    0    0     0          0         0     5000      50    0    0    0     0       0          0
  eth0: 1000000   900    0    0    0     0          0         0   250000     700    0    0    0     0       0          0
docker0:  77       1    0    0    0     0          0         0       88       1    0    0    0     0       0          0
`;

describe('разбор показаний ОС', () => {
  it('meminfo: занято считается от MemAvailable, подкачка — отдельно', () => {
    expect(parseMeminfo(MEMINFO)).toEqual({
      totalBytes: 3884200 * 1024,
      availableBytes: 2884200 * 1024,
      swap: { totalBytes: 1048576 * 1024, freeBytes: 524288 * 1024 },
    });
  });

  it('meminfo без подкачки — swap null; без MemAvailable — не разобрано', () => {
    expect(parseMeminfo('MemTotal: 100 kB\nMemAvailable: 50 kB\nSwapTotal: 0 kB\n')?.swap).toBeNull();
    expect(parseMeminfo('MemTotal: 100 kB\nMemFree: 50 kB\n')).toBeNull();
  });

  it('net/dev: принятые и отправленные байты каждого интерфейса, шапка пропускается', () => {
    expect(parseNetDev(NET_DEV)).toEqual([
      { name: 'lo', rxBytes: 5000, txBytes: 5000 },
      { name: 'eth0', rxBytes: 1000000, txBytes: 250000 },
      { name: 'docker0', rxBytes: 77, txBytes: 88 },
    ]);
  });

  it('петля и интерфейсы Docker — виртуальные, eth0 и wlan0 — нет', () => {
    expect(['lo', 'docker0', 'veth12ab', 'br-3f2a'].every(isVirtualInterface)).toBe(true);
    expect(['eth0', 'wlan0', 'end0'].some(isVirtualInterface)).toBe(false);
  });

  it('скорость канала: Мбит/с → бит/с; -1 и нечитаемая — неизвестна', () => {
    expect(parseLinkSpeed('1000\n')).toBe(1_000_000_000);
    expect(parseLinkSpeed('-1')).toBeNull();
    expect(parseLinkSpeed(null)).toBeNull();
  });

  it('температура зоны — из тысячных градуса; мусор датчика отбрасывается', () => {
    expect(parseThermalZone('48312\n')).toBe(48.312);
    expect(parseThermalZone('-273000')).toBeNull();
    expect(parseThermalZone('n/a')).toBeNull();
  });
});

describe('загрузка и скорости за интервал', () => {
  it('процессор: доля непростоя между снимками', () => {
    expect(cpuUsagePercent({ idle: 1000, total: 2000 }, { idle: 1300, total: 3000 })).toBe(70);
    expect(cpuUsagePercent({ idle: 1000, total: 2000 }, { idle: 1000, total: 2000 })).toBeNull();
  });

  it('скорость: байт в секунду; счётчик сбросился — неизвестна', () => {
    expect(rate(1000, 5000, 2)).toBe(2000);
    expect(rate(5000, 1000, 2)).toBeNull();
    expect(rate(undefined, 1000, 2)).toBeNull();
  });
});

describe('SystemMetricsSampler', () => {
  function fakeSource(step: { value: number }): SystemMetricsSource {
    return {
      cpuTimes: () => ({ idle: 1000 + step.value * 500, total: 2000 + step.value * 2000 }),
      cpuCount: () => 4,
      loadAverage: () => [0.5, 0.25, 0.125],
      memory: async () => ({ totalBytes: 4000, availableBytes: 1000, swap: null }),
      disk: async () => ({ totalBytes: 10_000, availableBytes: 3000, freeBytes: 3500 }),
      network: async () => [{ name: 'eth0', rxBytes: step.value * 4000, txBytes: step.value * 1000, linkSpeedBitsPerSecond: 100_000_000 }],
      temperatureCelsius: async () => 51.26,
      systemUptimeSeconds: () => 3600,
      processRssBytes: () => 123,
      processUptimeSeconds: () => 60,
    };
  }

  it('первый снимок — без загрузки и скоростей, второй — за интервал между ними', async () => {
    const step = { value: 0 };
    const sampler = new SystemMetricsSampler(fakeSource(step), '/data', () => null);

    const first = await sampler.sample(new Date('2026-10-13T10:00:00Z'));
    expect(first.cpu.usagePercent).toBeNull();
    expect(first.network).toEqual([{ name: 'eth0', rxBytesPerSecond: null, txBytesPerSecond: null, linkSpeedBitsPerSecond: 100_000_000 }]);
    expect(first.memory).toEqual({ totalBytes: 4000, usedBytes: 3000 });
    expect(first.disk).toEqual({ totalBytes: 10_000, usedBytes: 6500, freeBytes: 3000 });
    expect(first.cpu.temperatureCelsius).toBe(51.3);
    expect(first.cpu.loadAverage).toEqual({ one: 0.5, five: 0.25, fifteen: 0.13 });

    step.value = 1;
    const second = await sampler.sample(new Date('2026-10-13T10:00:02Z'));
    expect(second.cpu.usagePercent).toBe(75);
    expect(second.network![0]).toMatchObject({ rxBytesPerSecond: 2000, txBytesPerSecond: 500 });
  });

  it('кадр несёт задержку цикла из монитора (шаг 252)', async () => {
    let lag: EventLoopLag | null = null;
    const sampler = new SystemMetricsSampler(fakeSource({ value: 0 }), '/data', () => lag);

    expect((await sampler.sample()).eventLoop).toBeNull();
    lag = { p99Ms: 12.5, maxMs: 40.1, windowSeconds: 60 };
    expect((await sampler.sample()).eventLoop).toEqual({ p99Ms: 12.5, maxMs: 40.1, windowSeconds: 60 });
  });
});
