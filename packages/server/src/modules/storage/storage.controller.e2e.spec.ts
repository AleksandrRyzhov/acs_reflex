import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_STORAGE_SETTINGS,
  type ErrorResponse,
  type StorageFilesOverview,
  StorageOverview,
  type StoragePreview,
  type StorageSettings,
  type StorageSettingsValues,
} from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';
import { setStorageSettings } from '../../testing/storage-settings';
import { PassagePhotoStorage } from '../devices/events/passage-photo-storage';
import { IntercomSnapshotStore } from '../intercom/missed/intercom-snapshot-store';
import { ReportOriginalStore } from '../reports/documents/report-original-store';
import { OS_SYSTEM_METRICS_SOURCE, SYSTEM_METRICS_SOURCE } from '../system/metrics/system-metrics.source';
import { StorageSettingsService } from './storage-settings.service';

const DAY = 86_400_000;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const GB = 1024 ** 3;

/** Сроки хранения через API (шаг 232, ADR-0047, п. 3, 5, 6). */
describe('GET/PUT /storage/settings (e2e)', () => {
  let e2e: E2eApp;
  let photosDir: string;
  let snapshotsDir: string;
  let originalsDir: string;

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-storage-photos-'));
    snapshotsDir = await mkdtemp(join(tmpdir(), 'reflex-storage-snapshots-'));
    originalsDir = await mkdtemp(join(tmpdir(), 'reflex-storage-originals-'));
    e2e = await createE2eApp('storage-settings', {
      config: { passagePhotosDir: photosDir, intercomSnapshotsDir: snapshotsDir, reportOriginalsDir: originalsDir },
      // Карта памяти — свои числа: statfs машины, где идут тесты, не проверить точно.
      override: (builder) =>
        builder.overrideProvider(SYSTEM_METRICS_SOURCE).useValue({
          ...OS_SYSTEM_METRICS_SOURCE,
          disk: async () => ({ totalBytes: 32 * GB, availableBytes: 20 * GB, freeBytes: 21 * GB }),
        }),
    });
  });

  afterAll(async () => {
    await e2e?.close();
    for (const dir of [photosDir, snapshotsDir, originalsDir]) {
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function auditRows(): Promise<Array<{ summary: string | null; actorUserId: string | null }>> {
    return e2e.prisma.event.findMany({
      where: { type: 'storage.settingsChanged' },
      select: { summary: true, actorUserId: true },
      orderBy: { id: 'asc' },
    });
  }

  function values(overrides: Partial<StorageSettingsValues> = {}): StorageSettingsValues {
    const { updatedAt: _updatedAt, updatedBy: _updatedBy, ...current } = e2e.get(StorageSettingsService).view();
    return { ...current, ...overrides };
  }

  it('GET с system.view — 200, сроки строки первого запуска', async () => {
    const viewer = await e2e.operator(['system.view']);
    const res = await viewer.get<StorageSettings>('/storage/settings');

    expect(res.status).toBe(200);
    // Оригиналы — 0: test-app-config задаёт REPORT_ORIGINALS_RETENTION_DAYS как прежний .env.
    expect(res.body).toMatchObject({ ...DEFAULT_STORAGE_SETTINGS, reportOriginalsRetentionDays: 0, updatedBy: null });
  });

  it('GET без system.view — 403', async () => {
    const other = await e2e.operator(['personas.view']);
    expect((await other.get('/storage/settings')).status).toBe(403);
  });

  it('PUT с system.view (без system.storage) — 403', async () => {
    const viewer = await e2e.operator(['system.view']);
    expect((await viewer.put('/storage/settings', values({ passagePhotosRetentionDays: 60 }))).status).toBe(403);
  });

  it('PUT с system.storage — 200, аудит только с изменёнными полями, автор — оператор', async () => {
    const keeper = await e2e.operator(['system.storage']);
    const before = (await auditRows()).length;

    const res = await keeper.put<StorageSettings>(
      '/storage/settings',
      values({ intercomSnapshotsRetentionDays: 30, eventsArchiveAfterMonths: null }),
    );

    expect(res.status).toBe(200);
    expect(res.body.intercomSnapshotsRetentionDays).toBe(30);
    expect(res.body.eventsArchiveAfterMonths).toBeNull();
    expect(res.body.updatedBy).not.toBeNull();
    const rows = (await auditRows()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.summary).toBe(
      'Изменены сроки хранения данных: снимки звонящих: 90 дней → 30 дней, автоархив событий: 36 месяцев → выключен',
    );
    expect(rows[0]!.actorUserId).toBe(res.body.updatedBy!.id);
  });

  it('повтор тех же значений — 200, без новой записи аудита и без смены updated_at', async () => {
    const keeper = await e2e.operator(['system.storage']);
    const current = e2e.get(StorageSettingsService).view();
    const before = (await auditRows()).length;

    const res = await keeper.put<StorageSettings>('/storage/settings', values());

    expect(res.status).toBe(200);
    expect(res.body.updatedAt).toBe(current.updatedAt);
    expect(await auditRows()).toHaveLength(before);
  });

  it('вне диапазона — 400 с fieldErrors по каждому полю', async () => {
    const keeper = await e2e.operator(['system.storage']);
    const res = await keeper.put<ErrorResponse>('/storage/settings', {
      passagePhotosRetentionDays: 6,
      intercomSnapshotsRetentionDays: 1096,
      reportOriginalsRetentionDays: 29,
      eventsArchiveAfterMonths: 2,
    });

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors ?? {}).sort()).toEqual([
      'eventsArchiveAfterMonths',
      'intercomSnapshotsRetentionDays',
      'passagePhotosRetentionDays',
      'reportOriginalsRetentionDays',
    ]);
    expect(res.body.fieldErrors?.reportOriginalsRetentionDays).toContain('0');
  });

  it('суперадмин без явных прав — 200', async () => {
    const res = await e2e.superadmin().put<StorageSettings>('/storage/settings', values({ reportOriginalsRetentionDays: 30 }));

    expect(res.status).toBe(200);
    expect(res.body.reportOriginalsRetentionDays).toBe(30);
  });

  it('новый срок кадров действует без перезапуска: кадр 100-дневной давности, PUT 30 дней — день удалён', async () => {
    await setStorageSettings(e2e, { passagePhotosRetentionDays: 365 });
    const storage = e2e.get(PassagePhotoStorage);
    const old = { deviceId: 'storage-device', serialNo: 1n, deviceTime: new Date(Date.now() - 100 * DAY) };
    const fresh = { deviceId: 'storage-device', serialNo: 2n, deviceTime: new Date(Date.now() - 10 * DAY) };
    expect(await storage.save(old, JPEG)).toBe('saved');
    expect(await storage.save(fresh, JPEG)).toBe('saved');

    const res = await e2e.superadmin().put('/storage/settings', values({ passagePhotosRetentionDays: 30 }));
    expect(res.status).toBe(200);
    // Уборку запустил слушатель смены срока; sweepSoon дожидается этого прохода.
    await storage.sweepSoon();

    expect(await storage.find(old)).toBeNull();
    expect(await storage.find(fresh)).not.toBeNull();
    expect(storage.isPastRetention(old)).toBe(true);
  });

  // --- Шаг 233: занятое место и предпросмотр удаления ---

  /** День `offset` суток назад, ГГГГ-ММ-ДД по UTC — как раскладывают хранилища. */
  function dayAgo(offset: number): string {
    return new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);
  }

  /** Файлы заданных размеров в папке дня хранилища. */
  async function layDay(root: string, day: string, sizes: number[]): Promise<void> {
    const dir = join(root, ...day.split('-'));
    await mkdir(dir, { recursive: true });
    for (const [i, size] of sizes.entries()) {
      await writeFile(join(dir, `file-${i}.bin`), new Uint8Array(size));
    }
  }

  async function emptyDirs(): Promise<void> {
    for (const dir of [photosDir, snapshotsDir, originalsDir]) {
      for (const entry of await readdir(dir)) await rm(join(dir, entry), { recursive: true, force: true });
    }
  }

  /** Сроки по умолчанию и дождаться уборки, которую запустила их смена. */
  async function defaultRetention(): Promise<void> {
    await setStorageSettings(e2e, { ...DEFAULT_STORAGE_SETTINGS });
    await Promise.all([
      e2e.get(PassagePhotoStorage).sweepSoon(),
      e2e.get(IntercomSnapshotStore).sweepSoon(),
      e2e.get(ReportOriginalStore).sweepSoon(),
    ]);
  }

  /** Уборка без удаления (всё в сроке) — сбрасывает кэш замера всех трёх хранилищ. */
  async function resetMeasureCache(): Promise<void> {
    await e2e.get(PassagePhotoStorage).sweep();
    await e2e.get(IntercomSnapshotStore).sweep();
    await e2e.get(ReportOriginalStore).sweep();
  }

  it('GET /storage с system.view — цифры совпадают с разложенными файлами; чужие файлы не считаются', async () => {
    await defaultRetention();
    await emptyDirs();
    await layDay(photosDir, dayAgo(2), [100, 200]);
    await layDay(photosDir, dayAgo(1), [50]);
    await writeFile(join(photosDir, 'readme.txt'), 'not ours');
    await mkdir(join(photosDir, 'tmp'), { recursive: true });
    await writeFile(join(photosDir, 'tmp', 'x.bin'), new Uint8Array(1000));
    await layDay(snapshotsDir, dayAgo(3), [10]);
    await resetMeasureCache();

    const viewer = await e2e.operator(['system.view']);
    const res = await viewer.get<StorageOverview>('/storage');

    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual(e2e.get(StorageSettingsService).view());
    expect(res.body.disk).toEqual({ totalBytes: 32 * GB, freeBytes: 20 * GB });
    // Шаг 244: быстрая часть файлов не несёт, они — в GET /storage/files.
    expect(res.body).not.toHaveProperty('files');
    const filesRes = await viewer.get<StorageFilesOverview>('/storage/files');
    expect(filesRes.status).toBe(200);
    expect(filesRes.body.files).toEqual({
      passagePhotos: { files: 3, bytes: 350, oldestDay: dayAgo(2) },
      intercomSnapshots: { files: 1, bytes: 10, oldestDay: dayAgo(3) },
      reportOriginals: { files: 0, bytes: 0, oldestDay: null },
    });
    const { database } = res.body;
    expect(database.databaseBytes).toBeGreaterThan(0);
    expect(database.events.bytes).toBeGreaterThan(0);
    expect(database.events.estimatedRows).toBeGreaterThanOrEqual(0);
    expect(database.events.oldestMonth).toMatch(/^\d{4}-\d{2}$/);
    // Партиции наперёд (будущие месяцы) в «самый новый месяц» не идут.
    expect(database.events.newestMonth! <= new Date().toISOString().slice(0, 7)).toBe(true);
    expect(database.archive).toBeNull();

    // Рост (шаг 241): самый старый день — 3 дня назад, значит, наблюдение не меньше 3 дней, а файлы окна —
    // те же 350 байт, разделённые на дни наблюдения. Сегодняшнего дня здесь нет.
    const { growth } = filesRes.body;
    expect(growth.observedDays).toBeGreaterThanOrEqual(3);
    expect(growth.files.passagePhotos.bytesPerDay * growth.observedDays).toBeCloseTo(350);
    expect(growth.files.passagePhotos.filesPerDay * growth.observedDays).toBeCloseTo(3);
    expect(growth.files.reportOriginals).toEqual({ bytesPerDay: 0, filesPerDay: 0 });
    expect(growth.events.bytesPerDay).toBeGreaterThan(0);
  });

  it('GET /storage без system.view — 403', async () => {
    const other = await e2e.operator(['personas.view']);
    expect((await other.get('/storage/files')).status).toBe(403);
    expect((await other.get('/storage')).status).toBe(403);
  });

  it('кэш замера: второй GET в течение 10 минут каталог не обходит, после уборки — обходит', async () => {
    const storage = e2e.get(PassagePhotoStorage);
    await resetMeasureCache();
    const measure = spyOn(storage, 'measure');
    try {
      const viewer = await e2e.operator(['system.view']);
      expect((await viewer.get('/storage/files')).status).toBe(200);
      expect((await viewer.get('/storage/files')).status).toBe(200);
      expect(measure).toHaveBeenCalledTimes(1);

      await storage.sweep();
      expect((await viewer.get('/storage/files')).status).toBe(200);
      expect(measure).toHaveBeenCalledTimes(2);
    } finally {
      measure.mockRestore();
    }
  });

  it('кэш замера: одновременные запросы ждут один обход', async () => {
    const storage = e2e.get(PassagePhotoStorage);
    await resetMeasureCache();
    const measure = spyOn(storage, 'measure');
    try {
      const viewer = await e2e.operator(['system.view']);
      const responses = await Promise.all([viewer.get('/storage/files'), viewer.get('/storage/files'), viewer.get('/storage/files')]);
      expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(measure).toHaveBeenCalledTimes(1);
    } finally {
      measure.mockRestore();
    }
  });

  /** Кадры уменьшаются 90 → 30, снимки растут 90 → 120, оригиналы 365 → 0 («удалится всё»). */
  function shrinkingValues(): StorageSettingsValues {
    return { ...DEFAULT_STORAGE_SETTINGS, passagePhotosRetentionDays: 30, intercomSnapshotsRetentionDays: 120, reportOriginalsRetentionDays: 0 };
  }

  async function layPreviewFiles(): Promise<void> {
    await defaultRetention();
    await emptyDirs();
    await layDay(photosDir, dayAgo(40), [10, 10]);
    await layDay(photosDir, dayAgo(20), [10]);
    await layDay(snapshotsDir, dayAgo(40), [10]);
    await layDay(originalsDir, dayAgo(100), [5]);
  }

  it('preview без system.storage (только system.view) — 403', async () => {
    const viewer = await e2e.operator(['system.view']);
    expect((await viewer.post('/storage/settings/preview', shrinkingValues())).status).toBe(403);
  });

  it('preview: у уменьшенных сроков — что удалится, у увеличенного — null; ничего не удалено', async () => {
    await layPreviewFiles();
    const keeper = await e2e.operator(['system.storage']);

    const res = await keeper.post<StoragePreview>('/storage/settings/preview', shrinkingValues());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      files: {
        passagePhotos: { files: 2, bytes: 20, fromDay: dayAgo(40), toDay: dayAgo(40) },
        intercomSnapshots: null,
        reportOriginals: { files: 1, bytes: 5, fromDay: dayAgo(100), toDay: dayAgo(100) },
      },
      archive: null,
    });
    // Предпросмотр только читает: сроки и файлы на месте.
    expect(e2e.get(StorageSettingsService).current()).toEqual(DEFAULT_STORAGE_SETTINGS);
    expect(await readdir(join(photosDir, ...dayAgo(40).split('-')))).toHaveLength(2);
  });

  it('preview: вне диапазона — 400 с fieldErrors', async () => {
    const keeper = await e2e.operator(['system.storage']);
    const res = await keeper.post<ErrorResponse>('/storage/settings/preview', { ...shrinkingValues(), passagePhotosRetentionDays: 6 });

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors ?? {})).toEqual(['passagePhotosRetentionDays']);
  });

  it('аудит storage.settingsChanged — с итогом предпросмотра: сколько файлов ушло под удаление', async () => {
    await layPreviewFiles();
    const keeper = await e2e.operator(['system.storage']);
    const before = (await auditRows()).length;

    const res = await keeper.put<StorageSettings>('/storage/settings', shrinkingValues());
    expect(res.status).toBe(200);

    const rows = (await auditRows()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.summary).toBe(
      'Изменены сроки хранения данных: кадры проходов: 90 дней → 30 дней, снимки звонящих: 90 дней → 120 дней, ' +
        'оригиналы PDF: 365 дней → не хранить. ' +
        'По новому сроку удаляются: кадры проходов — 2 файла (20 Б), оригиналы PDF — 1 файл (5 Б)',
    );

    // Уборка по новым срокам удалила ровно то, что обещал предпросмотр.
    await e2e.get(PassagePhotoStorage).sweepSoon();
    await e2e.get(ReportOriginalStore).sweepSoon();
    const viewer = await e2e.operator(['system.view']);
    const overview = await viewer.get<StorageFilesOverview>('/storage/files');
    expect(overview.body.files.passagePhotos).toEqual({ files: 1, bytes: 10, oldestDay: dayAgo(20) });
    expect(overview.body.files.reportOriginals).toEqual({ files: 0, bytes: 0, oldestDay: null });
    expect(overview.body.files.intercomSnapshots.files).toBe(1);
  });
});
