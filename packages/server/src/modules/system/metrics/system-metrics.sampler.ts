import type { EventLoopLag, SystemMetrics, SystemNetworkInterface } from '@reflex/shared';
import type { CpuTimes, NetworkCounters, SystemMetricsSource } from './system-metrics.source';

/**
 * Снимок показаний для кадра мониторинга. Загрузка процессора и скорости
 * сети — разница с прошлым снимком, поэтому сэмплер живёт, пока поток
 * кто-то смотрит, и создаётся заново при следующем зрителе: разница через
 * час простоя была бы средним за час, а не «сейчас».
 */
export class SystemMetricsSampler {
  private previous: { at: number; cpu: CpuTimes; network: Map<string, NetworkCounters> } | null = null;

  constructor(
    private readonly source: SystemMetricsSource,
    private readonly dataDir: string,
    /** Задержка цикла событий — из монитора, он работает и без зрителя (шаг 252). */
    private readonly eventLoopLag: () => EventLoopLag | null,
  ) {}

  async sample(now: Date = new Date()): Promise<SystemMetrics> {
    const [memory, disk, network, temperatureCelsius] = await Promise.all([
      this.source.memory(),
      this.source.disk(this.dataDir),
      this.source.network(),
      this.source.temperatureCelsius(),
    ]);
    const cpu = this.source.cpuTimes();
    const at = now.getTime();
    const previous = this.previous;
    const seconds = previous ? (at - previous.at) / 1000 : 0;

    this.previous = { at, cpu, network: new Map((network ?? []).map((counters) => [counters.name, counters])) };

    const load = this.source.loadAverage();
    return {
      sampledAt: now.toISOString(),
      cpu: {
        usagePercent: previous ? cpuUsagePercent(previous.cpu, cpu) : null,
        cores: this.source.cpuCount(),
        loadAverage: load && { one: round2(load[0]), five: round2(load[1]), fifteen: round2(load[2]) },
        temperatureCelsius: temperatureCelsius === null ? null : Math.round(temperatureCelsius * 10) / 10,
      },
      memory: { totalBytes: memory.totalBytes, usedBytes: memory.totalBytes - memory.availableBytes },
      swap: memory.swap && { totalBytes: memory.swap.totalBytes, usedBytes: memory.swap.totalBytes - memory.swap.freeBytes },
      disk: disk && {
        totalBytes: disk.totalBytes,
        usedBytes: disk.totalBytes - disk.freeBytes,
        freeBytes: disk.availableBytes,
      },
      network:
        network &&
        network.map(
          (counters): SystemNetworkInterface => ({
            name: counters.name,
            rxBytesPerSecond: rate(previous?.network.get(counters.name)?.rxBytes, counters.rxBytes, seconds),
            txBytesPerSecond: rate(previous?.network.get(counters.name)?.txBytes, counters.txBytes, seconds),
            linkSpeedBitsPerSecond: counters.linkSpeedBitsPerSecond,
          }),
        ),
      process: { rssBytes: this.source.processRssBytes(), uptimeSeconds: this.source.processUptimeSeconds() },
      systemUptimeSeconds: this.source.systemUptimeSeconds(),
      eventLoop: this.eventLoopLag(),
    };
  }
}

/** Доля непростоя за интервал, % с одним знаком; счётчики не сдвинулись — `null`. */
export function cpuUsagePercent(before: CpuTimes, after: CpuTimes): number | null {
  const total = after.total - before.total;
  if (total <= 0) return null;
  const busy = total - (after.idle - before.idle);
  return Math.min(100, Math.max(0, Math.round((busy / total) * 1000) / 10));
}

/**
 * Байт в секунду. Счётчик уменьшился (интерфейс пересоздан, переполнение
 * 32-битного счётчика на старом ядре) — скорость за этот интервал неизвестна.
 */
export function rate(before: number | undefined, after: number, seconds: number): number | null {
  if (before === undefined || seconds <= 0 || after < before) return null;
  return Math.round((after - before) / seconds);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
