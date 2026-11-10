import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DAY_MS,
  daysPastCutoff,
  isDayPastCutoff,
  listDayFolders,
  measureDayFolders,
  previewDaysPastCutoff,
  removeDaysPastCutoff,
  SweepListeners,
} from './day-folders';

/** Обход папок дней трёх хранилищ (шаг 233). */
describe('day-folders', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reflex-day-folders-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function layDay(day: string, sizes: number[]): Promise<void> {
    const dir = join(root, ...day.split('-'));
    await mkdir(dir, { recursive: true });
    for (const [i, size] of sizes.entries()) await writeFile(join(dir, `f${i}.jpg`), new Uint8Array(size));
  }

  it('день старше границы, только если вся его последняя секунда раньше неё (граница дня — UTC)', () => {
    const day = Date.UTC(2026, 9, 1);
    expect(isDayPastCutoff(day, day + DAY_MS)).toBe(true);
    expect(isDayPastCutoff(day, day + DAY_MS - 1)).toBe(false);
    // 02:00 2 октября по Минску — ещё 1 октября 23:00 UTC: день 1-го не закончился.
    expect(isDayPastCutoff(day, Date.UTC(2026, 9, 1, 23, 0))).toBe(false);
  });

  it('какие дни старше срока: от старого к новому, по UTC-полуночи', async () => {
    await layDay('2026-10-03', [1]);
    await layDay('2026-09-30', [1]);
    await layDay('2026-10-01', [1]);

    const cutoff = Date.UTC(2026, 9, 2, 12, 0);
    expect((await daysPastCutoff(root, cutoff)).map((d) => d.day)).toEqual(['2026-09-30', '2026-10-01']);
    expect((await listDayFolders(root)).map((d) => d.day)).toEqual(['2026-09-30', '2026-10-01', '2026-10-03']);
  });

  it('пустой каталог и каталога нет — ноль файлов, предпросмотр null, уборка 0', async () => {
    expect(await measureDayFolders(root)).toEqual({ files: 0, bytes: 0, oldestDay: null, days: [] });
    expect(await previewDaysPastCutoff(root, Date.now())).toBeNull();
    expect(await removeDaysPastCutoff(root, Date.now())).toBe(0);

    const missing = join(root, 'no-such');
    expect(await measureDayFolders(missing)).toEqual({ files: 0, bytes: 0, oldestDay: null, days: [] });
    expect(await previewDaysPastCutoff(missing, Date.now())).toBeNull();
  });

  it('чужие файлы и папки в корне не считаются и не удаляются', async () => {
    await layDay('2026-09-01', [100, 20]);
    await writeFile(join(root, 'readme.txt'), 'not ours');
    await mkdir(join(root, 'backup', '01'), { recursive: true });
    await writeFile(join(root, 'backup', '01', 'x.jpg'), new Uint8Array(500));
    // Файл (не папка) с цифровым именем на уровне года — тоже не день.
    await writeFile(join(root, '2025'), 'x');

    expect(await measureDayFolders(root)).toEqual({
      files: 2,
      bytes: 120,
      oldestDay: '2026-09-01',
      days: [{ day: '2026-09-01', files: 2, bytes: 120 }],
    });
    expect(await removeDaysPastCutoff(root, Date.UTC(2027, 0, 1))).toBe(1);
    expect((await readdir(root)).sort()).toEqual(['2025', 'backup', 'readme.txt']);
  });

  it('предпросмотр: файлы, байты и диапазон дней — ровно то, что удаляет уборка', async () => {
    await layDay('2026-09-01', [10, 20]);
    await layDay('2026-09-02', [30]);
    await layDay('2026-09-10', [40]);
    const cutoff = Date.UTC(2026, 8, 5);

    expect(await previewDaysPastCutoff(root, cutoff)).toEqual({
      files: 3,
      bytes: 60,
      fromDay: '2026-09-01',
      toDay: '2026-09-02',
    });
    expect(await removeDaysPastCutoff(root, cutoff)).toBe(2);
    expect(await measureDayFolders(root)).toEqual({
      files: 1,
      bytes: 40,
      oldestDay: '2026-09-10',
      days: [{ day: '2026-09-10', files: 1, bytes: 40 }],
    });
  });

  it('замер — размеры по дням для скорости роста (шаг 241)', async () => {
    await layDay('2026-09-02', [5, 5, 5]);
    await layDay('2026-09-01', [10]);
    expect((await measureDayFolders(root)).days).toEqual([
      { day: '2026-09-01', files: 1, bytes: 10 },
      { day: '2026-09-02', files: 3, bytes: 15 },
    ]);
  });

  it('уборка убирает опустевшие месяцы и годы', async () => {
    await layDay('2025-12-31', [1]);
    await layDay('2026-01-05', [1]);
    await layDay('2026-02-01', [1]);

    expect(await removeDaysPastCutoff(root, Date.UTC(2026, 0, 20))).toBe(2);
    expect(await readdir(root)).toEqual(['2026']);
    expect(await readdir(join(root, '2026'))).toEqual(['02']);
  });

  it('подписчики уборки: зовутся все, сбой одного не мешает остальным, отписка работает', () => {
    const listeners = new SweepListeners();
    const calls: string[] = [];
    listeners.add(() => {
      throw new Error('boom');
    });
    const off = listeners.add(() => calls.push('a'));
    listeners.add(() => calls.push('b'));

    listeners.notify();
    off();
    listeners.notify();

    expect(calls).toEqual(['a', 'b', 'b']);
  });
});
