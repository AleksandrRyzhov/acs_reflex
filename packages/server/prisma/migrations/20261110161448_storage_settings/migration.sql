-- CreateTable
CREATE TABLE "storage_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "passage_photos_retention_days" SMALLINT NOT NULL DEFAULT 90,
    "intercom_snapshots_retention_days" SMALLINT NOT NULL DEFAULT 90,
    "report_originals_retention_days" SMALLINT NOT NULL DEFAULT 365,
    "events_archive_after_months" SMALLINT DEFAULT 36,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_user_id" UUID,

    CONSTRAINT "storage_settings_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Шаг 232 (ADR-0047, п. 1): ограничения, которых Prisma не выражает. Диапазоны — STORAGE_LIMITS в shared.
-- Строку миграция не вставляет: её создаёт сервер при запуске значениями из .env прежних версий (п. 2).
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_single_row" CHECK ("id" = 1);
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_passage_photos_retention_days_range"
  CHECK ("passage_photos_retention_days" BETWEEN 7 AND 1095);
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_intercom_snapshots_retention_days_range"
  CHECK ("intercom_snapshots_retention_days" BETWEEN 7 AND 1095);
-- 0 — оригиналы не хранятся.
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_report_originals_retention_days_range"
  CHECK ("report_originals_retention_days" = 0 OR "report_originals_retention_days" BETWEEN 30 AND 3650);
-- NULL — автоархив выключен.
ALTER TABLE "storage_settings" ADD CONSTRAINT "storage_settings_events_archive_after_months_range"
  CHECK ("events_archive_after_months" BETWEEN 3 AND 120);
