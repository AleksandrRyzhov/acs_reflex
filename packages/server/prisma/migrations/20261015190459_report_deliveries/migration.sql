-- CreateTable
CREATE TABLE "report_deliveries" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "preset_id" UUID NOT NULL,
    "frequency" TEXT NOT NULL,
    "time_minute" SMALLINT NOT NULL,
    "day_of_month" SMALLINT,
    "format" TEXT NOT NULL,
    "last_run_at" TIMESTAMP(3),
    "last_run_status" TEXT,
    "last_error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_delivery_weekdays" (
    "delivery_id" UUID NOT NULL,
    "weekday" SMALLINT NOT NULL,

    CONSTRAINT "report_delivery_weekdays_pkey" PRIMARY KEY ("delivery_id","weekday")
);

-- CreateTable
CREATE TABLE "report_delivery_recipients" (
    "delivery_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,

    CONSTRAINT "report_delivery_recipients_pkey" PRIMARY KEY ("delivery_id","recipient_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "report_deliveries_name_key" ON "report_deliveries"("name");

-- CreateIndex
CREATE INDEX "report_deliveries_preset_id_idx" ON "report_deliveries"("preset_id");

-- CreateIndex
CREATE INDEX "report_delivery_recipients_recipient_id_idx" ON "report_delivery_recipients"("recipient_id");

-- AddForeignKey
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "report_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_delivery_weekdays" ADD CONSTRAINT "report_delivery_weekdays_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "report_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_delivery_recipients" ADD CONSTRAINT "report_delivery_recipients_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "report_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_delivery_recipients" ADD CONSTRAINT "report_delivery_recipients_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "notification_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 166 (ADR-0032, п. 5): ограничения, которых Prisma не выражает.
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_frequency" CHECK (
  "frequency" IN ('daily', 'monthly')
);
-- День месяца — ровно у ежемесячной; 29–31 бывают не в каждом месяце.
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_day_of_month" CHECK (
  ("frequency" = 'monthly') = ("day_of_month" IS NOT NULL) AND ("day_of_month" IS NULL OR "day_of_month" BETWEEN 1 AND 28)
);
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_time_minute" CHECK (
  "time_minute" BETWEEN 0 AND 1439
);
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_format" CHECK (
  "format" IN ('pdf', 'summary', 'both')
);
-- Итог и момент последнего запуска — вместе или ни одного.
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_last_run" CHECK (
  ("last_run_status" IS NULL OR "last_run_status" IN ('ok', 'failed', 'skipped'))
  AND ("last_run_status" IS NULL) = ("last_run_at" IS NULL)
);
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_name_not_blank" CHECK (length(btrim("name")) > 0);
ALTER TABLE "report_delivery_weekdays" ADD CONSTRAINT "report_delivery_weekdays_weekday" CHECK (
  "weekday" BETWEEN 1 AND 7
);
