import { describe, expect, it } from 'bun:test';
import {
  STORAGE_FORECAST_RESERVE_BYTES,
  forecastStorageFill,
  storageCeiling,
  type StorageForecastInput,
  type StorageGrowth,
} from './forecast';
import { DEFAULT_STORAGE_SETTINGS, type StorageSettingsValues } from './settings';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const RESERVE = STORAGE_FORECAST_RESERVE_BYTES;

function growth(parts: { photos?: number; snapshots?: number; originals?: number; events?: number; days?: number } = {}): StorageGrowth {
  return {
    observedDays: parts.days ?? 14,
    files: {
      passagePhotos: { bytesPerDay: parts.photos ?? 0, filesPerDay: 0 },
      intercomSnapshots: { bytesPerDay: parts.snapshots ?? 0, filesPerDay: 0 },
      reportOriginals: { bytesPerDay: parts.originals ?? 0, filesPerDay: 0 },
    },
    events: { bytesPerDay: parts.events ?? 0, rowsPerDay: 0 },
  };
}

function input(freeBytes: number, g: StorageGrowth, files: Partial<StorageForecastInput['files']> = {}): StorageForecastInput {
  return {
    freeBytes,
    files: { passagePhotos: 0, intercomSnapshots: 0, reportOriginals: 0, ...files },
    growth: g,
  };
}

const settings = (patch: Partial<StorageSettingsValues> = {}): StorageSettingsValues => ({ ...DEFAULT_STORAGE_SETTINGS, ...patch });

function daysLeft(result: ReturnType<typeof forecastStorageFill>): number | null {
  if (result.status !== 'ready') throw new Error('expected ready forecast');
  return result.daysLeft;
}

describe('forecastStorageFill — прогноз заполнения карты (ADR-0048)', () => {
  it('файлы со сроком упираются в потолок', () => {
    // 100 МБ в день × 90 дней = потолок ≈ 8,8 ГБ; свободно 20 ГБ сверх резерва — не заполнится никогда.
    const result = forecastStorageFill(input(RESERVE + 20 * GB, growth({ photos: 100 * MB })), settings());
    expect(result).toEqual({
      status: 'ready',
      daysLeft: null,
      ceilings: { passagePhotos: 9000 * MB, intercomSnapshots: 0, reportOriginals: 0 },
    });
  });

  it('потолок больше свободного — заполнится, пока растёт', () => {
    // 1 ГБ в день при сроке 90: свободно 30 ГБ — 30 дней.
    expect(daysLeft(forecastStorageFill(input(RESERVE + 30 * GB, growth({ photos: GB })), settings()))).toBe(30);
  });

  it('журнал растёт без предела', () => {
    // 10 МБ в день, свободно 3650 × 10 МБ − день: 3649 дней.
    expect(daysLeft(forecastStorageFill(input(RESERVE + 3649 * 10 * MB, growth({ events: 10 * MB })), settings()))).toBe(3649);
  });

  it('файлы выходят на потолок, дальше растёт только журнал', () => {
    // Кадры 100 МБ/день до потолка 90 дней (уже занято 0) + журнал 50 МБ/день.
    // За 90 дней: 150 × 90 = 13 500 МБ; затем 50 МБ/день. Свободно 18 500 МБ → 90 + 100 = 190 дней.
    const result = forecastStorageFill(input(RESERVE + 18_500 * MB, growth({ photos: 100 * MB, events: 50 * MB })), settings());
    expect(daysLeft(result)).toBe(190);
  });

  it('всё в потолках и журнал не растёт — больше 10 лет', () => {
    const result = forecastStorageFill(
      input(RESERVE + 10 * GB, growth({ photos: 10 * MB }), { passagePhotos: 900 * MB }),
      settings(),
    );
    expect(daysLeft(result)).toBeNull();
  });

  it('дольше 10 лет — тоже null', () => {
    expect(daysLeft(forecastStorageFill(input(RESERVE + 4000 * MB, growth({ events: MB })), settings()))).toBeNull();
  });

  it('мало данных — ждать N дней', () => {
    expect(forecastStorageFill(input(100 * GB, growth({ photos: GB, days: 3 })), settings())).toEqual({
      status: 'insufficientData',
      daysToWait: 4,
    });
  });

  it('занято больше потолка — освобождение не засчитывается', () => {
    // Срок уменьшили до 7 дней: потолок 700 МБ, занято 5 ГБ. Кадры не растут и не «возвращают» место.
    const result = forecastStorageFill(
      input(RESERVE + 70 * MB, growth({ photos: 100 * MB, events: 10 * MB }), { passagePhotos: 5 * GB }),
      settings({ passagePhotosRetentionDays: 7 }),
    );
    expect(daysLeft(result)).toBe(7);
  });

  it('уже ниже резерва — 0 дней', () => {
    expect(daysLeft(forecastStorageFill(input(RESERVE - 1, growth({ events: MB })), settings()))).toBe(0);
  });

  it('оригиналы со сроком 0 — потолок 0', () => {
    const result = forecastStorageFill(
      input(RESERVE + 10 * MB, growth({ originals: 5 * MB })),
      settings({ reportOriginalsRetentionDays: 0 }),
    );
    expect(result).toMatchObject({ status: 'ready', daysLeft: null, ceilings: { reportOriginals: 0 } });
  });

  it('потолок под полем срока — рост × срок', () => {
    expect(storageCeiling({ bytesPerDay: 2 * MB, filesPerDay: 10 }, 30)).toBe(60 * MB);
    expect(storageCeiling({ bytesPerDay: 2 * MB, filesPerDay: 10 }, 0)).toBe(0);
  });
});
