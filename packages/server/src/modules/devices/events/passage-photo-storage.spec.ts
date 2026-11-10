import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../../../config/app-config.service';
import { fakeStorageSettings } from '../../../testing/storage-settings';
import { StorageFilesRegistry } from '../../storage/storage-files.registry';
import {
  DEFAULT_PASSAGE_PHOTO_SETTINGS,
  PassagePhotoStorage,
  passagePhotoKeyOfRow,
  passagePhotoRelativePath,
  type PassagePhotoKey,
} from './passage-photo-storage';

const DEVICE = '0b8f4f7e-6f3a-4b8e-9c61-2d4a5e6f7a8b';
const DAY = 86_400_000;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]);
const NOW = Date.UTC(2026, 8, 29, 12, 0, 0);

const key = (serialNo: number, time: number): PassagePhotoKey => ({ deviceId: DEVICE, serialNo: BigInt(serialNo), deviceTime: new Date(time) });

describe('кадры проходов на диске', () => {
  let root: string;
  let free: number;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reflex-passage-photos-'));
    free = 10 * 1024 ** 3;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function storage(overrides: Partial<typeof DEFAULT_PASSAGE_PHOTO_SETTINGS> = {}): PassagePhotoStorage {
    const config = { passagePhotosDir: root } as AppConfigService;
    return new PassagePhotoStorage(
      config,
      fakeStorageSettings({ passagePhotosRetentionDays: 90 }),
      { ...DEFAULT_PASSAGE_PHOTO_SETTINGS, freeSpaceCheckMs: 0, ...overrides },
      async () => free,
      new StorageFilesRegistry(),
    );
  }

  it('путь — день по UTC, устройство, номер события и секунды времени устройства', () => {
    // 01:30 30 сентября по Минску — ещё 29-е по UTC.
    const time = Date.UTC(2026, 8, 29, 22, 30, 5, 700);
    expect(passagePhotoRelativePath(key(1303, time))).toBe(`2026/09/29/${DEVICE}_1303_${Math.floor(time / 1000)}.jpg`);
  });

  it('ключ строки — время устройства: occurred_at, а при неправдоподобном — device_reported_at', () => {
    const occurredAt = new Date(NOW);
    const reported = new Date(NOW - 400 * DAY);
    expect(passagePhotoKeyOfRow({ deviceId: DEVICE, serialNo: 5n, occurredAt, deviceReportedAt: null }).deviceTime).toEqual(occurredAt);
    expect(passagePhotoKeyOfRow({ deviceId: DEVICE, serialNo: 5n, occurredAt, deviceReportedAt: reported }).deviceTime).toEqual(reported);
  });

  it('кадр пишется и находится по ключу; повтор (досылка при переподключении) — тот же файл', async () => {
    const photos = storage();
    expect(await photos.save(key(1, NOW), JPEG, NOW)).toBe('saved');
    const path = await photos.find(key(1, NOW));
    expect(path).not.toBeNull();
    expect(new Uint8Array(await readFile(path!))).toEqual(JPEG);

    expect(await photos.save(key(1, NOW), new Uint8Array([0xff, 0xd8, 0]), NOW)).toBe('exists');
    expect(new Uint8Array(await readFile(path!))).toEqual(JPEG);
    // Без временных файлов рядом.
    expect(await readdir(join(root, '2026/09/29'))).toHaveLength(1);
  });

  it('тот же номер в другое время (журнал терминала сброшен) — другой кадр', async () => {
    const photos = storage();
    await photos.save(key(1, NOW), JPEG, NOW);
    expect(await photos.find(key(1, NOW + 60_000))).toBeNull();
  });

  it('старше срока хранения — не пишется: следующая уборка его бы удалила', async () => {
    expect(await storage().save(key(1, NOW - 91 * DAY), JPEG, NOW)).toBe('expired');
    expect(await readdir(root)).toEqual([]);
  });

  it('больше предела — не пишется', async () => {
    expect(await storage({ maxPhotoBytes: 4 }).save(key(1, NOW), JPEG, NOW)).toBe('tooLarge');
  });

  it('свободного места меньше порога — кадры не сохраняются, признак для health; место вернулось — снова пишутся', async () => {
    const photos = storage({ minFreeBytes: 1024 });
    free = 1023;
    expect(await photos.save(key(1, NOW), JPEG, NOW)).toBe('lowSpace');
    expect(photos.lowSpace()).toBe(new Date(NOW).toISOString());

    free = 1024;
    expect(await photos.save(key(1, NOW), JPEG, NOW + 1)).toBe('saved');
    expect(photos.lowSpace()).toBeNull();
  });

  it('уборка удаляет дни старше срока целиком, опустевшие месяцы и годы — тоже; свежие дни и чужое не трогает', async () => {
    const photos = storage();
    const today = NOW;
    const edge = NOW - 89 * DAY; // ещё в сроке
    const old = NOW - 91 * DAY; // 30 июня — вне срока
    const older = Date.UTC(2025, 11, 31, 23, 0, 0); // прошлый год целиком вне срока
    for (const [serial, time] of [[1, today], [2, edge], [3, old], [4, older]] as const) {
      const path = join(root, passagePhotoRelativePath(key(serial, time)));
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, JPEG);
    }
    await mkdir(join(root, 'lost+found'));

    expect(await photos.sweep(NOW)).toBe(2);

    expect(await photos.find(key(1, today))).not.toBeNull();
    expect(await photos.find(key(2, edge))).not.toBeNull();
    expect(await photos.find(key(3, old))).toBeNull();
    expect((await readdir(root)).sort()).toEqual(['2026', 'lost+found']);
    expect((await readdir(join(root, '2026'))).sort()).toEqual(['07', '09']);
  });

  it('уборка пустого или ещё не созданного каталога — ничего', async () => {
    await rm(root, { recursive: true, force: true });
    expect(await storage().sweep(NOW)).toBe(0);
  });
});
