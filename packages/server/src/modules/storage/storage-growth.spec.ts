import { describe, expect, it } from 'bun:test';
import { STORAGE_GROWTH_WINDOW_DAYS } from '@reflex/shared';
import type { DaySize } from './day-folders';
import { storageGrowth, type StorageGrowthInput } from './storage-growth';
import type { EventsPartitionUsage } from './storage-usage.repository';

// «Сейчас» — 11 ноября 2026, полдень UTC: окно — 28 октября … 10 ноября.
const NOW = new Date(Date.UTC(2026, 10, 11, 12));

function days(from: string, count: number, files: number, bytes: number): DaySize[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => ({
    day: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
    files,
    bytes,
  }));
}

function partition(month: string, bytes: number, reltuples: number): EventsPartitionUsage {
  return { name: `events_${month.replace('-', '_')}`, lowerBound: `${month}-01 00:00:00`, bytes: BigInt(bytes), reltuples };
}

function input(patch: Partial<StorageGrowthInput> = {}): StorageGrowthInput {
  const empty = { oldestDay: null, days: [] };
  return {
    now: NOW,
    files: { passagePhotos: empty, intercomSnapshots: empty, reportOriginals: empty },
    retention: { passagePhotos: 90, intercomSnapshots: 90, reportOriginals: 365 },
    events: [],
    archived: false,
    firstEventAt: null,
    ...patch,
  };
}

describe('storageGrowth — скорость роста (шаг 241, ADR-0048)', () => {
  it('файлы — полные дни окна, сегодняшний не в счёт', () => {
    // 30 дней по 10 файлов и 1000 байт, плюс сегодня огромный день — его не видно.
    const photos = [...days('2026-10-12', 30, 10, 1000), { day: '2026-11-11', files: 999, bytes: 999_999 }];
    const growth = storageGrowth(input({ files: { ...input().files, passagePhotos: { oldestDay: '2026-10-12', days: photos } } }));
    expect(growth.observedDays).toBe(STORAGE_GROWTH_WINDOW_DAYS);
    expect(growth.files.passagePhotos).toEqual({ bytesPerDay: 1000, filesPerDay: 10 });
  });

  it('пустое хранилище при достаточном возрасте — рост 0', () => {
    const growth = storageGrowth(
      input({ files: { ...input().files, passagePhotos: { oldestDay: '2026-09-01', days: days('2026-10-28', 14, 1, 1) } } }),
    );
    expect(growth.files.intercomSnapshots).toEqual({ bytesPerDay: 0, filesPerDay: 0 });
  });

  it('возраст по первому событию: молодая система делит на прожитые дни', () => {
    // Система работает 4 полных дня: 4 дня по 100 байт — 100 в день, а не 400 / 14.
    const growth = storageGrowth(
      input({
        firstEventAt: new Date(Date.UTC(2026, 10, 7, 9)),
        files: { ...input().files, passagePhotos: { oldestDay: '2026-11-07', days: days('2026-11-07', 4, 1, 100) } },
      }),
    );
    expect(growth.observedDays).toBe(4);
    expect(growth.files.passagePhotos.bytesPerDay).toBe(100);
  });

  it('срок меньше окна — делим на срок', () => {
    const growth = storageGrowth(
      input({
        firstEventAt: new Date(Date.UTC(2025, 0, 1)),
        retention: { passagePhotos: 7, intercomSnapshots: 90, reportOriginals: 365 },
        files: { ...input().files, passagePhotos: { oldestDay: '2026-11-04', days: days('2026-11-04', 7, 2, 700) } },
      }),
    );
    expect(growth.files.passagePhotos).toEqual({ bytesPerDay: 700, filesPerDay: 2 });
  });

  it('непустой архив — система старше окна, даже без файлов и событий', () => {
    expect(storageGrowth(input({ archived: true })).observedDays).toBe(STORAGE_GROWTH_WINDOW_DAYS);
  });

  it('данных нет — 0 дней наблюдения', () => {
    expect(storageGrowth(input()).observedDays).toBe(0);
  });

  it('журнал — по полному прошлому месяцу, если система старше него', () => {
    const growth = storageGrowth(
      input({
        firstEventAt: new Date(Date.UTC(2026, 5, 1)),
        // Октябрь — 31 день: 31 000 байт и 3100 строк → 1000 и 100 в день; ноябрь (текущий) не в счёт.
        events: [partition('2026-10', 31_000, 3100), partition('2026-11', 99_999, 9999)],
      }),
    );
    expect(growth.events).toEqual({ bytesPerDay: 1000, rowsPerDay: 100 });
  });

  it('журнал молодой системы — всё, что есть, на возраст; партиции наперёд не в счёт', () => {
    const growth = storageGrowth(
      input({
        // Ровно 10 суток до «сейчас».
        firstEventAt: new Date(NOW.getTime() - 10 * 86_400_000),
        events: [partition('2026-10', 2000, 200), partition('2026-11', 3000, -1), partition('2026-12', 8192, 0)],
      }),
    );
    expect(growth.events).toEqual({ bytesPerDay: 500, rowsPerDay: 20 });
  });
});
