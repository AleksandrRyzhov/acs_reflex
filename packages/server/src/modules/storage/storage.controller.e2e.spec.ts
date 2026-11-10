import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_STORAGE_SETTINGS, type ErrorResponse, type StorageSettings, type StorageSettingsValues } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';
import { setStorageSettings } from '../../testing/storage-settings';
import { PassagePhotoStorage } from '../devices/events/passage-photo-storage';
import { StorageSettingsService } from './storage-settings.service';

const DAY = 86_400_000;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/** Сроки хранения через API (шаг 232, ADR-0047, п. 3, 5, 6). */
describe('GET/PUT /storage/settings (e2e)', () => {
  let e2e: E2eApp;
  let photosDir: string;

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-storage-photos-'));
    e2e = await createE2eApp('storage-settings', { config: { passagePhotosDir: photosDir } });
  });

  afterAll(async () => {
    await e2e?.close();
    if (photosDir) await rm(photosDir, { recursive: true, force: true });
  });

  async function auditRows(): Promise<Array<{ summary: string; actorUserId: string | null }>> {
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
});
