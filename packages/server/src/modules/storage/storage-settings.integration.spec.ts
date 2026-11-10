import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { DEFAULT_STORAGE_SETTINGS, type StorageSettingsField } from '@reflex/shared';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';

/** Имя нарушенного ограничения — из текста ошибки драйвера (CHECK не даёт `meta.constraint`). */
function describeError(error: unknown): string {
  const meta = (error as { meta?: unknown }).meta;
  return `${error instanceof Error ? error.message : String(error)} ${JSON.stringify(meta ?? null)}`;
}

/**
 * Ограничения `storage_settings` (шаг 232, ADR-0047, п. 1) — напрямую в БД, мимо Zod.
 * Каждая граница — свой тест: снизу и сверху.
 */
describe('storage_settings — ограничения БД', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('storage-settings');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    // Миграция строку не вставляет (п. 2) — тест создаёт её сам.
    await prisma.storageSettings.deleteMany();
    await prisma.storageSettings.create({ data: { id: 1 } });
  });

  async function set(field: StorageSettingsField, value: number | null): Promise<void> {
    await prisma.storageSettings.update({ where: { id: 1 }, data: { [field]: value } });
  }

  async function rejected(field: StorageSettingsField, value: number | null, constraint: string): Promise<void> {
    const error = await expectRejects(() => set(field, value));
    expect(describeError(error)).toContain(constraint);
  }

  it('миграция строку не вставляет; значения по умолчанию колонок — как в STORAGE_LIMITS', async () => {
    await prisma.storageSettings.deleteMany();
    expect(await prisma.storageSettings.count()).toBe(0);

    const row = await prisma.storageSettings.create({ data: { id: 1 } });
    expect({
      passagePhotosRetentionDays: row.passagePhotosRetentionDays,
      intercomSnapshotsRetentionDays: row.intercomSnapshotsRetentionDays,
      reportOriginalsRetentionDays: row.reportOriginalsRetentionDays,
      eventsArchiveAfterMonths: row.eventsArchiveAfterMonths,
    }).toEqual(DEFAULT_STORAGE_SETTINGS);
    expect(row.updatedByUserId).toBeNull();
  });

  it('вторая строка (id = 2) отклоняется', async () => {
    const error = await expectRejects(() => prisma.storageSettings.create({ data: { id: 2 } }));
    expect(describeError(error)).toContain('storage_settings_single_row');
  });

  it('кадры проходов: 7 и 1095 допустимы', async () => {
    await set('passagePhotosRetentionDays', 7);
    await set('passagePhotosRetentionDays', 1095);
  });

  it('кадры проходов: 6 — отказ (граница снизу)', async () => {
    await rejected('passagePhotosRetentionDays', 6, 'storage_settings_passage_photos_retention_days_range');
  });

  it('кадры проходов: 1096 — отказ (граница сверху)', async () => {
    await rejected('passagePhotosRetentionDays', 1096, 'storage_settings_passage_photos_retention_days_range');
  });

  it('снимки звонящих: 7 и 1095 допустимы, 0 — нет', async () => {
    await set('intercomSnapshotsRetentionDays', 7);
    await set('intercomSnapshotsRetentionDays', 1095);
    await rejected('intercomSnapshotsRetentionDays', 0, 'storage_settings_intercom_snapshots_retention_days_range');
  });

  it('снимки звонящих: 6 — отказ (граница снизу)', async () => {
    await rejected('intercomSnapshotsRetentionDays', 6, 'storage_settings_intercom_snapshots_retention_days_range');
  });

  it('снимки звонящих: 1096 — отказ (граница сверху)', async () => {
    await rejected('intercomSnapshotsRetentionDays', 1096, 'storage_settings_intercom_snapshots_retention_days_range');
  });

  it('оригиналы PDF: 0 (не хранить), 30 и 3650 допустимы', async () => {
    await set('reportOriginalsRetentionDays', 0);
    await set('reportOriginalsRetentionDays', 30);
    await set('reportOriginalsRetentionDays', 3650);
  });

  it('оригиналы PDF: 29 — отказ (граница снизу)', async () => {
    await rejected('reportOriginalsRetentionDays', 29, 'storage_settings_report_originals_retention_days_range');
  });

  it('оригиналы PDF: 1 — отказ (между «не хранить» и минимумом)', async () => {
    await rejected('reportOriginalsRetentionDays', 1, 'storage_settings_report_originals_retention_days_range');
  });

  it('оригиналы PDF: 3651 — отказ (граница сверху)', async () => {
    await rejected('reportOriginalsRetentionDays', 3651, 'storage_settings_report_originals_retention_days_range');
  });

  it('автоархив: NULL (выключен), 3 и 120 допустимы', async () => {
    await set('eventsArchiveAfterMonths', null);
    await set('eventsArchiveAfterMonths', 3);
    await set('eventsArchiveAfterMonths', 120);
  });

  it('автоархив: 2 — отказ (граница снизу)', async () => {
    await rejected('eventsArchiveAfterMonths', 2, 'storage_settings_events_archive_after_months_range');
  });

  it('автоархив: 121 — отказ (граница сверху)', async () => {
    await rejected('eventsArchiveAfterMonths', 121, 'storage_settings_events_archive_after_months_range');
  });

  it('удаление оператора обнуляет updated_by_user_id (SET NULL), строка остаётся', async () => {
    const user = await prisma.user.create({ data: { login: 'storage-op', passwordHash: 'x', displayName: 'Оператор' } });
    await prisma.storageSettings.update({ where: { id: 1 }, data: { updatedByUserId: user.id } });

    await prisma.user.delete({ where: { id: user.id } });
    expect((await prisma.storageSettings.findUniqueOrThrow({ where: { id: 1 } })).updatedByUserId).toBeNull();
  });
});
