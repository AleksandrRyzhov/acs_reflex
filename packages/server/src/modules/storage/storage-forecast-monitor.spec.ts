import { afterEach, describe, expect, it } from 'bun:test';
import {
  DEFAULT_STORAGE_SETTINGS,
  STORAGE_FORECAST_RESERVE_BYTES,
  type StorageOverview,
  type StorageSettingsValues,
} from '@reflex/shared';
import type { StorageSettingsListener } from './storage-settings.service';
import { StorageForecastMonitor } from './storage-forecast-monitor';

const MB = 1024 ** 2;

/** Обзор-подделка: свободно `free`, кадры растут на `photos` байт в день, журнал — на `events`. */
function overview(free: number | null, photos: number, events: number): StorageOverview {
  const store = { files: 0, bytes: 0, oldestDay: null };
  return {
    disk: free === null ? null : { totalBytes: 100 * 1024 * MB, freeBytes: free },
    files: { passagePhotos: store, intercomSnapshots: store, reportOriginals: store },
    growth: {
      observedDays: 14,
      files: {
        passagePhotos: { bytesPerDay: photos, filesPerDay: 1 },
        intercomSnapshots: { bytesPerDay: 0, filesPerDay: 0 },
        reportOriginals: { bytesPerDay: 0, filesPerDay: 0 },
      },
      events: { bytesPerDay: events, rowsPerDay: 1 },
    },
  } as unknown as StorageOverview;
}

function setup() {
  let current: StorageSettingsValues = { ...DEFAULT_STORAGE_SETTINGS };
  const listeners: StorageSettingsListener[] = [];
  const state = { next: overview(STORAGE_FORECAST_RESERVE_BYTES + 100 * MB, 0, 10 * MB) as StorageOverview | Error, calls: 0 };
  const settings = {
    current: () => current,
    view: () => ({ ...current, updatedAt: '', updatedBy: null }),
    onChange: (listener: StorageSettingsListener) => {
      listeners.push(listener);
      return () => undefined;
    },
  };
  // Обзор и файлы (шаг 244) — из одного подделанного ответа.
  const usage = {
    overview: async () => {
      state.calls += 1;
      if (state.next instanceof Error) throw state.next;
      return state.next;
    },
    filesOverview: async () => {
      if (state.next instanceof Error) throw state.next;
      return state.next;
    },
  };
  const monitor = new StorageForecastMonitor(usage as never, settings as never, { firstDelayMs: 3_600_000, intervalMs: 3_600_000 });
  monitor.onModuleInit();
  const change = (patch: Partial<StorageSettingsValues>) => {
    const prev = current;
    current = { ...current, ...patch };
    for (const listener of listeners) listener(prev, current);
  };
  return { monitor, state, change };
}

let active: StorageForecastMonitor | null = null;
afterEach(async () => {
  await active?.onModuleDestroy();
  active = null;
});

describe('StorageForecastMonitor — прогноз для health (шаг 242)', () => {
  it('до первого расчёта прогноза нет', () => {
    const { monitor } = setup();
    active = monitor;
    expect(monitor.forecast()).toBeNull();
    expect(monitor.daysLeft()).toBeNull();
  });

  it('пересчёт по запросу: журнал 10 МБ в день, свободно 100 МБ сверх резерва — 10 дней', async () => {
    const { monitor } = setup();
    active = monitor;
    await monitor.refresh();
    expect(monitor.daysLeft()).toBe(10);
  });

  it('пересчёт после смены сроков — по новым срокам', async () => {
    const { monitor, state, change } = setup();
    active = monitor;
    // Кадры 1 МБ в день: при сроке 90 дней потолок 90 МБ, журнал не растёт — 90 дней хватит на 100 МБ.
    state.next = overview(STORAGE_FORECAST_RESERVE_BYTES + 100 * MB, MB, 0);
    await monitor.refresh();
    expect(monitor.daysLeft()).toBeNull();

    // Срок 365 — потолок 365 МБ больше свободного: кончится через 100 дней.
    change({ passagePhotosRetentionDays: 365 });
    await monitor.settled();
    expect(monitor.daysLeft()).toBe(100);
  });

  it('сбой расчёта оставляет прошлый итог', async () => {
    const { monitor, state } = setup();
    active = monitor;
    await monitor.refresh();
    state.next = new Error('statfs failed');
    await monitor.refresh();
    expect(monitor.daysLeft()).toBe(10);
  });

  it('ОС не сообщила место — прогноза нет', async () => {
    const { monitor, state } = setup();
    active = monitor;
    state.next = overview(null, 0, MB);
    await monitor.refresh();
    expect(monitor.forecast()).toBeNull();
  });
});
