import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { StorageFilesUsage, StorageSweepPreview } from '@reflex/shared';

export const DAY_MS = 86_400_000;

/** Сколько `stat` идёт одновременно: папка дня кадров — ~2000 файлов, все сразу — лишняя нагрузка на SD. */
const STAT_BATCH = 64;

/**
 * Папка дня хранилища: `<root>/ГГГГ/ММ/ДД`. `start` — полночь дня по UTC (так
 * раскладывают все три хранилища: день — UTC от момента файла).
 */
export type DayFolder = { day: string; path: string; start: number };

/**
 * Раскладка файлов трёх хранилищ — кадров проходов, снимков звонящих и
 * оригиналов PDF (шаг 233, ADR-0047, п. 4, 20) — одна: `ГГГГ/ММ/ДД/<файл>`.
 * Обход, удаление и предпросмотр удаления — здесь, в одном месте: уборка и
 * предпросмотр выбирают дни одной функцией `daysPastCutoff` и не расходятся.
 */
export async function listDayFolders(root: string): Promise<DayFolder[]> {
  const days: DayFolder[] = [];
  for (const year of await digitFolders(root)) {
    const yearPath = join(root, year);
    for (const month of await digitFolders(yearPath)) {
      const monthPath = join(yearPath, month);
      for (const day of await digitFolders(monthPath)) {
        const start = Date.UTC(Number(year), Number(month) - 1, Number(day));
        days.push({ day: new Date(start).toISOString().slice(0, 10), path: join(monthPath, day), start });
      }
    }
  }
  return days.sort((a, b) => a.start - b.start);
}

/** Весь день старше границы: его последняя секунда раньше неё. */
export function isDayPastCutoff(dayStart: number, cutoff: number): boolean {
  return dayStart + DAY_MS <= cutoff;
}

/** Дни, которые уборка с этой границей удаляет, — от старого к новому. */
export async function daysPastCutoff(root: string, cutoff: number): Promise<DayFolder[]> {
  return (await listDayFolders(root)).filter((folder) => isDayPastCutoff(folder.start, cutoff));
}

/**
 * Уборка: удаляет папки дней старше границы целиком, а не файл за файлом;
 * опустевшие месяцы и годы — тоже. Возвращает число удалённых дней.
 */
export async function removeDaysPastCutoff(root: string, cutoff: number): Promise<number> {
  const days = await daysPastCutoff(root, cutoff);
  for (const folder of days) {
    await rm(folder.path, { recursive: true, force: true });
  }
  await removeEmptyMonthsAndYears(root);
  return days.length;
}

/** Предпросмотр уборки с этой границей; `null` — удалять нечего. Только чтение. */
export async function previewDaysPastCutoff(root: string, cutoff: number): Promise<StorageSweepPreview | null> {
  const days = await daysPastCutoff(root, cutoff);
  if (days.length === 0) return null;
  const { files, bytes } = await sizeOf(days);
  return { files, bytes, fromDay: days[0]!.day, toDay: days[days.length - 1]!.day };
}

/** Файлы и байты одного дня хранилища. */
export type DaySize = { day: string; files: number; bytes: number };

/**
 * Замер хранилища: итог для экрана и размеры по дням — из них скорость роста
 * (шаг 241, ADR-0048, п. 1) берётся тем же обходом, без второго прохода по карте.
 */
export type DayFoldersMeasure = StorageFilesUsage & { days: DaySize[] };

/** Сколько занимает хранилище: все папки дней (`readdir` + `stat`), только чтение. */
export async function measureDayFolders(root: string): Promise<DayFoldersMeasure> {
  const folders = await listDayFolders(root);
  const days = await daySizes(folders);
  let files = 0;
  let bytes = 0;
  for (const day of days) {
    files += day.files;
    bytes += day.bytes;
  }
  return { files, bytes, oldestDay: folders[0]?.day ?? null, days };
}

/**
 * Подписчики «уборка прошла» (шаг 233): кэш замера места сбрасывается после
 * каждого прохода хранилища. Сбой подписчика уборку не роняет.
 */
export class SweepListeners {
  private readonly listeners = new Set<() => void>();

  add(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Подписчик — кэш в памяти; его сбой не повод ронять уборку.
      }
    }
  }
}

/**
 * Файлы прямо в папках дней — так их пишут хранилища (временные `.tmp` при
 * оборванной записи тоже: уборка удаляет их вместе с днём).
 */
async function sizeOf(days: readonly DayFolder[]): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for (const day of await daySizes(days)) {
    files += day.files;
    bytes += day.bytes;
  }
  return { files, bytes };
}

/** Размер каждой папки дня; день, исчезнувший при обходе, — с нулями. */
async function daySizes(days: readonly DayFolder[]): Promise<DaySize[]> {
  const result: DaySize[] = [];
  for (const folder of days) {
    let files = 0;
    let bytes = 0;
    let names: string[];
    try {
      const entries = await readdir(folder.path, { withFileTypes: true });
      names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    } catch {
      result.push({ day: folder.day, files: 0, bytes: 0 }); // День удалила уборка между обходом и чтением.
      continue;
    }
    for (let i = 0; i < names.length; i += STAT_BATCH) {
      const sizes = await Promise.all(
        names.slice(i, i + STAT_BATCH).map(async (name) => {
          try {
            return (await stat(join(folder.path, name))).size;
          } catch {
            return null; // Файл исчез между readdir и stat.
          }
        }),
      );
      for (const size of sizes) {
        if (size === null) continue;
        files += 1;
        bytes += size;
      }
    }
    result.push({ day: folder.day, files, bytes });
  }
  return result;
}

async function removeEmptyMonthsAndYears(root: string): Promise<void> {
  for (const year of await digitFolders(root)) {
    const yearPath = join(root, year);
    for (const month of await digitFolders(yearPath)) {
      await removeIfEmpty(join(yearPath, month));
    }
    await removeIfEmpty(yearPath);
  }
}

/** Папки только из цифр: остальное в каталоге — не наше, не считаем и не удаляем. */
async function digitFolders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && /^\d{1,4}$/.test(entry.name)).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function removeIfEmpty(dir: string): Promise<void> {
  try {
    if ((await readdir(dir)).length === 0) await rm(dir, { recursive: true, force: true });
  } catch {
    // Уже нет или не читается — убирать нечего.
  }
}
