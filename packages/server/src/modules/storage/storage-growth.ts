import {
  STORAGE_FILE_STORES,
  STORAGE_GROWTH_WINDOW_DAYS,
  addArchiveMonths,
  archiveMonthOf,
  archiveMonthStart,
  type StorageFileStore,
  type StorageGrowth,
} from '@reflex/shared';
import { DAY_MS, type DaySize } from './day-folders';
import type { EventsPartitionUsage } from './storage-usage.repository';

export type StorageGrowthInput = {
  now: Date;
  /** Размеры по дням и самый старый день каждого хранилища (замер `measure()`). */
  files: Record<StorageFileStore, { oldestDay: string | null; days: readonly DaySize[] }>;
  /** Срок хранилища в днях; `0` — не хранится. */
  retention: Record<StorageFileStore, number>;
  /** Партиции оперативного журнала `events`. */
  events: readonly EventsPartitionUsage[];
  /** В архиве есть месяцы — система заведомо старше окна. */
  archived: boolean;
  /** Время самого раннего события журнала; `null` — журнал пуст. */
  firstEventAt: Date | null;
};

/**
 * Скорость роста данных (шаг 241, ADR-0048, п. 1–3). Чистая функция: всё, что
 * нужно, уже прочитано — папки дней обзором, партиции каталогом.
 *
 * - Возраст системы — от самого раннего из старейшего дня файлов и первого
 *   события; непустой архив — заведомо старше окна.
 * - Файлы — байты и файлы полных дней окна до сегодняшнего (UTC), делённые на
 *   `min(окно, возраст, срок)`: столько дней хранилище могло прожить.
 * - Журнал — полный прошлый месяц, если система старше его начала; иначе всё,
 *   что есть, делённое на возраст.
 */
export function storageGrowth(input: StorageGrowthInput): StorageGrowth {
  const todayStart = startOfUtcDay(input.now.getTime());
  const start = systemStart(input);
  const ageDays = start === null ? 0 : Math.max(0, (todayStart - startOfUtcDay(start)) / DAY_MS);
  const observedDays = input.archived ? STORAGE_GROWTH_WINDOW_DAYS : Math.min(STORAGE_GROWTH_WINDOW_DAYS, ageDays);

  const files = {} as StorageGrowth['files'];
  for (const store of STORAGE_FILE_STORES) {
    const retention = input.retention[store];
    const window = Math.min(observedDays, retention > 0 ? retention : observedDays);
    if (window <= 0) {
      files[store] = { bytesPerDay: 0, filesPerDay: 0 };
      continue;
    }
    const from = todayStart - window * DAY_MS;
    let bytes = 0;
    let count = 0;
    for (const day of input.files[store].days) {
      const dayStart = Date.parse(`${day.day}T00:00:00Z`);
      if (dayStart < from || dayStart >= todayStart) continue;
      bytes += day.bytes;
      count += day.files;
    }
    files[store] = { bytesPerDay: bytes / window, filesPerDay: count / window };
  }

  return { observedDays, files, events: journalGrowth(input, start) };
}

function journalGrowth(input: StorageGrowthInput, start: number | null): StorageGrowth['events'] {
  const previous = addArchiveMonths(archiveMonthOf(input.now), -1);
  const previousStart = archiveMonthStart(previous).getTime();
  const partition = input.events.find((item) => item.lowerBound.slice(0, 7) === previous);
  if (partition !== undefined && (input.archived || (start !== null && start <= previousStart))) {
    const days = (archiveMonthStart(addArchiveMonths(previous, 1)).getTime() - previousStart) / DAY_MS;
    return { bytesPerDay: Number(partition.bytes) / days, rowsPerDay: rows(partition) / days };
  }

  // Система моложе полного месяца: всё, что есть, на возраст.
  if (start === null) return { bytesPerDay: 0, rowsPerDay: 0 };
  const ageDays = Math.max(1, (input.now.getTime() - start) / DAY_MS);
  const current = archiveMonthOf(input.now);
  let bytes = 0;
  let count = 0;
  for (const item of input.events) {
    // Партиции наперёд пусты: их служебные страницы — не рост.
    if (item.lowerBound.slice(0, 7) > current) continue;
    bytes += Number(item.bytes);
    count += rows(item);
  }
  return { bytesPerDay: bytes / ageDays, rowsPerDay: count / ageDays };
}

/** Самое раннее свидетельство работы системы, мс; `null` — данных нет. */
function systemStart(input: StorageGrowthInput): number | null {
  const candidates: number[] = [];
  for (const store of STORAGE_FILE_STORES) {
    const oldest = input.files[store].oldestDay;
    if (oldest !== null) candidates.push(Date.parse(`${oldest}T00:00:00Z`));
  }
  if (input.firstEventAt !== null) candidates.push(input.firstEventAt.getTime());
  return candidates.length === 0 ? null : Math.min(...candidates);
}

function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** У ни разу не анализированной партиции `reltuples = -1` — это 0. */
function rows(partition: EventsPartitionUsage): number {
  return Math.max(0, partition.reltuples);
}
