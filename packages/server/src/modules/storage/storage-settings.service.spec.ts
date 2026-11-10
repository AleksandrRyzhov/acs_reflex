import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test';
import { Logger } from '@nestjs/common';
import { DEFAULT_STORAGE_SETTINGS } from '@reflex/shared';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../database/prisma.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { StorageSettingsRepository } from './storage-settings.repository';
import { StorageSettingsService } from './storage-settings.service';

type LegacyEnv = Partial<
  Pick<AppConfigService, 'passagePhotosRetentionDays' | 'intercomSnapshotRetentionDays' | 'reportOriginalsRetentionDays'>
>;

/**
 * Первый запуск и прежние переменные `.env` (шаг 232, ADR-0047, п. 2) — с реальной БД.
 * Изменение через API, аудит и права — в `storage.controller.e2e.spec.ts`.
 */
describe('StorageSettingsService — первый запуск', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaService;
  let warn: Mock<(message: unknown) => void>;

  beforeAll(async () => {
    database = await createIsolatedPrisma('storage-settings-service');
    prisma = database.prisma as unknown as PrismaService;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.storageSettings.deleteMany();
    warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  async function start(env: LegacyEnv = {}): Promise<StorageSettingsService> {
    // Аудит и доменные события первому запуску не нужны.
    const service = new StorageSettingsService(
      prisma,
      new StorageSettingsRepository(),
      null as never,
      null as never,
      null as never,
      env as AppConfigService,
      null as never,
    );
    await service.onModuleInit();
    return service;
  }

  function warnings(): string[] {
    return warn.mock.calls.map(([message]) => String(message));
  }

  it('без переменных — значения по умолчанию, без предупреждений', async () => {
    const service = await start();

    expect(service.current()).toEqual(DEFAULT_STORAGE_SETTINGS);
    expect(service.view().updatedBy).toBeNull();
    expect(warnings()).toEqual([]);
  });

  it('PASSAGE_PHOTOS_RETENTION_DAYS=180 — срок кадров 180, остальное по умолчанию', async () => {
    const service = await start({ passagePhotosRetentionDays: 180, reportOriginalsRetentionDays: 0 });

    expect(service.current()).toEqual({
      ...DEFAULT_STORAGE_SETTINGS,
      passagePhotosRetentionDays: 180,
      reportOriginalsRetentionDays: 0,
    });
    expect(warnings()).toEqual([]);
  });

  it('переменная вне диапазона — срок по умолчанию и предупреждение', async () => {
    // Прежний INTERCOM_SNAPSHOT_RETENTION_DAYS=0 («не хранить») теперь вне 7…1095.
    const service = await start({ passagePhotosRetentionDays: 5000, intercomSnapshotRetentionDays: 0 });

    expect(service.current()).toEqual(DEFAULT_STORAGE_SETTINGS);
    expect(warnings()).toHaveLength(2);
    expect(warnings()[0]).toContain('PASSAGE_PHOTOS_RETENTION_DAYS=5000');
    expect(warnings()[1]).toContain('INTERCOM_SNAPSHOT_RETENTION_DAYS=0');
  });

  it('второй запуск с другой переменной — строка не меняется, предупреждение на переменную', async () => {
    await start({ passagePhotosRetentionDays: 180 });
    warn.mockClear();

    const second = await start({ passagePhotosRetentionDays: 30, reportOriginalsRetentionDays: 365 });

    expect(second.current().passagePhotosRetentionDays).toBe(180);
    // Совпадающая переменная (365) молчит, расходящаяся — одна строка со ссылкой на экран.
    expect(warnings()).toEqual([
      'PASSAGE_PHOTOS_RETENTION_DAYS no longer applies: the retention is set in System → Storage (now 180 days)',
    ]);
  });

  it('строку уже вставила вторая копия сервера — читается её строка', async () => {
    await prisma.storageSettings.create({ data: { id: 1, passagePhotosRetentionDays: 45 } });

    const service = await start();
    expect(service.current().passagePhotosRetentionDays).toBe(45);
  });

  it('current() до onModuleInit — ошибка порядка модулей', () => {
    const service = new StorageSettingsService(
      prisma,
      new StorageSettingsRepository(),
      null as never,
      null as never,
      null as never,
      {} as AppConfigService,
      null as never,
    );
    expect(() => service.current()).toThrow(/before onModuleInit/);
  });
});
