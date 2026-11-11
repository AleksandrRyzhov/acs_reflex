-- Шаг 236 (ADR-0047, п. 17): сохранённый отчёт помнит галочку «+ архивные события» —
-- отчёт и рассылка по расписанию из набора строятся вместе с архивом журнала.
-- AlterTable
ALTER TABLE "report_presets" ADD COLUMN     "include_archive" BOOLEAN NOT NULL DEFAULT false;
