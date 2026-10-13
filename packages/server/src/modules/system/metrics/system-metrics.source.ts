import { readdir, readFile, statfs } from 'node:fs/promises';
import { cpus, freemem, loadavg, platform, totalmem, uptime } from 'node:os';
import { dirname } from 'node:path';

/** Счётчики процессора с загрузки ОС, мс: из разницы двух снимков — загрузка за интервал. */
export interface CpuTimes {
  readonly idle: number;
  readonly total: number;
}

export interface MemoryReading {
  readonly totalBytes: number;
  readonly availableBytes: number;
  readonly swap: { readonly totalBytes: number; readonly freeBytes: number } | null;
}

export interface DiskReading {
  readonly totalBytes: number;
  /** Свободно для непривилегированного процесса (`bavail`) — как «Доступно» у `df`. */
  readonly availableBytes: number;
  /** Свободно вообще (`bfree`), с резервом root: занято = всего − это. */
  readonly freeBytes: number;
}

/** Счётчики байт интерфейса с загрузки ОС. */
export interface NetworkCounters {
  readonly name: string;
  readonly rxBytes: number;
  readonly txBytes: number;
  readonly linkSpeedBitsPerSecond: number | null;
}

/**
 * Откуда мониторинг берёт показания ОС — токен, чтобы тест подставил свои
 * числа. Всё читается из `/proc`, `/sys` и `statfs`: это память ядра, не
 * SD-карта. Не Linux (разработка на Windows) — то, что есть в `node:os`.
 */
export interface SystemMetricsSource {
  cpuTimes(): CpuTimes;
  cpuCount(): number;
  loadAverage(): readonly [number, number, number] | null;
  memory(): Promise<MemoryReading>;
  disk(dir: string): Promise<DiskReading | null>;
  network(): Promise<NetworkCounters[] | null>;
  temperatureCelsius(): Promise<number | null>;
  systemUptimeSeconds(): number;
  processRssBytes(): number;
  processUptimeSeconds(): number;
}

export const SYSTEM_METRICS_SOURCE = Symbol('SYSTEM_METRICS_SOURCE');

const isLinux = platform() === 'linux';

export const OS_SYSTEM_METRICS_SOURCE: SystemMetricsSource = {
  cpuTimes() {
    let idle = 0;
    let total = 0;
    for (const cpu of cpus()) {
      const { user, nice, sys, idle: cpuIdle, irq } = cpu.times;
      idle += cpuIdle;
      total += user + nice + sys + cpuIdle + irq;
    }
    return { idle, total };
  },

  cpuCount: () => cpus().length,

  // На Windows loadavg() всегда [0, 0, 0] — это не «простой», а «не считается».
  loadAverage: () => (platform() === 'win32' ? null : (loadavg() as [number, number, number])),

  async memory() {
    if (isLinux) {
      try {
        const parsed = parseMeminfo(await readFile('/proc/meminfo', 'utf8'));
        if (parsed) return parsed;
      } catch {
        // /proc не смонтирован (контейнер без него) — ниже то, что знает node:os.
      }
    }
    return { totalBytes: totalmem(), availableBytes: freemem(), swap: null };
  },

  async disk(dir) {
    // Каталога ещё нет (новая установка) — ближайший существующий родитель, как в health.
    for (let current = dir; ; current = dirname(current)) {
      try {
        const stats = await statfs(current);
        return {
          totalBytes: stats.blocks * stats.bsize,
          availableBytes: stats.bavail * stats.bsize,
          freeBytes: stats.bfree * stats.bsize,
        };
      } catch {
        if (dirname(current) === current) return null;
      }
    }
  },

  async network() {
    if (!isLinux) return null;
    let text: string;
    try {
      text = await readFile('/proc/net/dev', 'utf8');
    } catch {
      return null;
    }
    const result: NetworkCounters[] = [];
    for (const counters of parseNetDev(text)) {
      if (isVirtualInterface(counters.name)) continue;
      const operstate = await readSysNet(counters.name, 'operstate');
      // Выключенный интерфейс (Wi-Fi без сети) — шум; `unknown` бывает у живых (ppp, tun).
      if (operstate === 'down') continue;
      result.push({ ...counters, linkSpeedBitsPerSecond: parseLinkSpeed(await readSysNet(counters.name, 'speed')) });
    }
    return result;
  },

  async temperatureCelsius() {
    if (!isLinux) return null;
    let zones: string[];
    try {
      zones = (await readdir('/sys/class/thermal')).filter((name) => name.startsWith('thermal_zone'));
    } catch {
      return null;
    }
    // У Orange Pi зон несколько (ядра, GPU, DDR) — важна самая горячая.
    let max: number | null = null;
    for (const zone of zones) {
      try {
        const celsius = parseThermalZone(await readFile(`/sys/class/thermal/${zone}/temp`, 'utf8'));
        if (celsius !== null && (max === null || celsius > max)) max = celsius;
      } catch {
        // Зона без датчика (бывает у выключенных) — пропускаем.
      }
    }
    return max;
  },

  systemUptimeSeconds: () => Math.floor(uptime()),
  processRssBytes: () => process.memoryUsage.rss(),
  processUptimeSeconds: () => Math.floor(process.uptime()),
};

async function readSysNet(name: string, file: string): Promise<string | null> {
  try {
    return (await readFile(`/sys/class/net/${name}/${file}`, 'utf8')).trim();
  } catch {
    // Wi-Fi на чтение speed отвечает EINVAL — скорости у него нет.
    return null;
  }
}

/**
 * `/proc/meminfo`: значения в кБ. `MemAvailable` (ядро ≥ 3.14) — сколько
 * можно занять без подкачки; `MemFree` без кэша ФС показал бы Pi «забитым».
 */
export function parseMeminfo(text: string): MemoryReading | null {
  const values = new Map<string, number>();
  for (const line of text.split('\n')) {
    const match = /^(\w+):\s+(\d+)/.exec(line);
    if (match) values.set(match[1]!, Number(match[2]) * 1024);
  }
  const totalBytes = values.get('MemTotal');
  const availableBytes = values.get('MemAvailable');
  if (totalBytes === undefined || availableBytes === undefined) return null;
  const swapTotal = values.get('SwapTotal') ?? 0;
  return {
    totalBytes,
    availableBytes,
    swap: swapTotal > 0 ? { totalBytes: swapTotal, freeBytes: values.get('SwapFree') ?? 0 } : null,
  };
}

/** `/proc/net/dev`: после двух строк шапки — `имя: rx_bytes … (8 полей) tx_bytes …`. */
export function parseNetDev(text: string): { name: string; rxBytes: number; txBytes: number }[] {
  const result: { name: string; rxBytes: number; txBytes: number }[] = [];
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const fields = line.slice(colon + 1).trim().split(/\s+/).map(Number);
    if (!name || fields.length < 9 || fields.some(Number.isNaN)) continue;
    result.push({ name, rxBytes: fields[0]!, txBytes: fields[8]! });
  }
  return result;
}

/** Петля и сети Docker (в нём Postgres): трафик внутри машины, а не по сети объекта. */
export function isVirtualInterface(name: string): boolean {
  return name === 'lo' || name.startsWith('docker') || name.startsWith('veth') || name.startsWith('br-');
}

/** `/sys/class/net/*\/speed` — Мбит/с; `-1` и пусто — скорость неизвестна. */
export function parseLinkSpeed(text: string | null): number | null {
  if (text === null) return null;
  const mbits = Number(text);
  return Number.isFinite(mbits) && mbits > 0 ? mbits * 1_000_000 : null;
}

/** Температура зоны — в тысячных градуса; вне разумного диапазона — датчик врёт или выключен. */
export function parseThermalZone(text: string): number | null {
  const millidegrees = Number(text.trim());
  if (!Number.isFinite(millidegrees)) return null;
  const celsius = millidegrees / 1000;
  return celsius > -50 && celsius < 150 ? celsius : null;
}
