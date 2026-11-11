import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../../../config/app-config.service';
import { fakeStorageSettings } from '../../../testing/storage-settings';
import { StorageFilesRegistry } from '../../storage/storage-files.registry';
import { DEFAULT_REPORT_ORIGINAL_SETTINGS, ReportOriginalStore } from './report-original-store';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 29, 12, 0, 0);
const SEALED = new Uint8Array([0x52, 0x58, 0x4f, 0x31, 1, 2, 3]);

describe('хранилище оригиналов документов (ADR-0041)', () => {
  let root: string;
  let free: number;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reflex-report-originals-'));
    free = 10 * 1024 ** 3;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function store(retentionDays = 365): ReportOriginalStore {
    const config = { reportOriginalsDir: root } as AppConfigService;
    return new ReportOriginalStore(
      config,
      fakeStorageSettings({ reportOriginalsRetentionDays: retentionDays }),
      { ...DEFAULT_REPORT_ORIGINAL_SETTINGS, freeSpaceCheckMs: 0, sweepIntervalMs: 0 },
      async () => free,
      new StorageFilesRegistry(),
    );
  }

  it('файл — в папке дня по UTC от момента выгрузки; читается тем же номером и датой', async () => {
    const originals = store();
    // 01:30 30 октября по Москве — ещё 29-е по UTC.
    const generatedAt = new Date(Date.UTC(2026, 9, 29, 22, 30));

    expect(await originals.save('ABCDEFGHJKMN', generatedAt, SEALED, NOW)).toBe(true);
    expect(await readdir(join(root, '2026', '10', '29'))).toEqual(['ABCDEFGHJKMN.rxo']);
    expect(new Uint8Array((await originals.read('ABCDEFGHJKMN', generatedAt))!)).toEqual(SEALED);
    expect(await originals.state('ABCDEFGHJKMN', generatedAt, NOW)).toBe('available');
  });

  it('нет файла — missing, read — null', async () => {
    const originals = store();
    const generatedAt = new Date(NOW);
    expect(await originals.state('ABCDEFGHJKMN', generatedAt, NOW)).toBe('missing');
    expect(await originals.read('ABCDEFGHJKMN', generatedAt)).toBeNull();
  });

  it('старше срока — expired, даже если уборка ещё не удалила файл', async () => {
    const originals = store(30);
    const generatedAt = new Date(NOW - 31 * DAY);
    expect(await originals.save('ABCDEFGHJKMN', generatedAt, SEALED, NOW)).toBe(true);

    expect(await originals.state('ABCDEFGHJKMN', generatedAt, NOW)).toBe('expired');
    expect(originals.keptUntil(generatedAt)).toEqual(new Date(generatedAt.getTime() + 30 * DAY));
  });

  it('срок 0 — оригиналы не хранятся: не пишет, missing, срока нет', async () => {
    const originals = store(0);
    const generatedAt = new Date(NOW);

    expect(originals.enabled).toBe(false);
    expect(await originals.save('ABCDEFGHJKMN', generatedAt, SEALED, NOW)).toBe(false);
    expect(await readdir(root)).toEqual([]);
    expect(await originals.state('ABCDEFGHJKMN', generatedAt, NOW)).toBe('missing');
    expect(originals.keptUntil(generatedAt)).toBeNull();
  });

  it('свободного места меньше порога — не пишет; место вернулось — снова пишет', async () => {
    const originals = store();
    free = 100 * 1024 ** 2;
    expect(await originals.save('ABCDEFGHJKMN', new Date(NOW), SEALED, NOW)).toBe(false);

    free = 10 * 1024 ** 3;
    expect(await originals.save('ABCDEFGHJKMN', new Date(NOW), SEALED, NOW + 1)).toBe(true);
  });

  it('уборка удаляет дни старше срока целиком, опустевшие месяцы и годы; свежие дни и чужое не трогает', async () => {
    const originals = store(30);
    await originals.save('OLD000000000', new Date(Date.UTC(2025, 11, 31, 10)), SEALED, NOW);
    await originals.save('OLD111111111', new Date(NOW - 40 * DAY), SEALED, NOW);
    await originals.save('NEW000000000', new Date(NOW - 5 * DAY), SEALED, NOW);
    await mkdir(join(root, 'notes'));
    await writeFile(join(root, 'notes', 'readme.txt'), 'не наше');

    expect(await originals.sweep(NOW)).toBe(2);
    expect((await readdir(root)).sort()).toEqual(['2026', 'notes']);
    expect(await readdir(join(root, '2026'))).toEqual(['10']);
    expect(await originals.state('NEW000000000', new Date(NOW - 5 * DAY), NOW)).toBe('available');
  });

  it('уборка ещё не созданного каталога — ничего', async () => {
    await rm(root, { recursive: true, force: true });
    expect(await store().sweep(NOW)).toBe(0);
    expect(await store(0).sweep(NOW)).toBe(0);
  });

  it('срок 0 — уборка удаляет все оригиналы, и сегодняшние тоже (ADR-0047, п. 3)', async () => {
    await store(365).save('OLD000000000', new Date(NOW - 100 * DAY), SEALED, NOW);
    await store(365).save('NEW000000000', new Date(NOW), SEALED, NOW);

    expect(await store(0).sweep(NOW)).toBe(2);
    expect(await readdir(root)).toEqual([]);
  });

  it('смена срока в настройках сразу запускает уборку новым сроком; вызовы во время прохода склеиваются', async () => {
    const settings = fakeStorageSettings({ reportOriginalsRetentionDays: 365 });
    const originals = new ReportOriginalStore(
      { reportOriginalsDir: root } as AppConfigService,
      settings,
      { ...DEFAULT_REPORT_ORIGINAL_SETTINGS, freeSpaceCheckMs: 0, sweepIntervalMs: 0 },
      async () => free,
      new StorageFilesRegistry(),
    );
    originals.onModuleInit();
    try {
      await originals.save('OLD000000000', new Date(Date.now() - 100 * DAY), SEALED);
      await originals.save('NEW000000000', new Date(Date.now() - 5 * DAY), SEALED);

      settings.set({ eventsArchiveAfterMonths: 12 });
      await originals.sweepSoon();
      expect(await originals.state('OLD000000000', new Date(Date.now() - 100 * DAY))).toBe('available');

      settings.set({ reportOriginalsRetentionDays: 30 });
      // Проход уже идёт после set: эти два вызова дают один следующий, а не два параллельных.
      await Promise.all([originals.sweepSoon(), originals.sweepSoon()]);
      expect(await originals.read('OLD000000000', new Date(Date.now() - 100 * DAY))).toBeNull();
      expect(await originals.state('NEW000000000', new Date(Date.now() - 5 * DAY))).toBe('available');
    } finally {
      await originals.onModuleDestroy();
    }
  });
});
