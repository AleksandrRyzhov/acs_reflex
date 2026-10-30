-- AlterTable
ALTER TABLE "notification_fold_items" ADD COLUMN     "serial_no" BIGINT,
ADD COLUMN     "trigger" TEXT;

-- AlterTable
ALTER TABLE "notification_outbox" ADD COLUMN     "missed_batch_id" UUID;

-- CreateTable
CREATE TABLE "notification_missed_events" (
    "batch_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "device_name" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "serial_no" BIGINT NOT NULL,
    "trigger" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_missed_events_pkey" PRIMARY KEY ("batch_id","occurred_at","serial_no")
);

-- CreateIndex
CREATE INDEX "notification_missed_events_created_at_idx" ON "notification_missed_events"("created_at");

-- CreateIndex
CREATE INDEX "notification_missed_events_rule_id_idx" ON "notification_missed_events"("rule_id");

-- CreateIndex
CREATE INDEX "notification_missed_events_recipient_id_idx" ON "notification_missed_events"("recipient_id");

-- AddForeignKey
ALTER TABLE "notification_missed_events" ADD CONSTRAINT "notification_missed_events_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_missed_events" ADD CONSTRAINT "notification_missed_events_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "notification_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 218: ограничения, которых Prisma не выражает.
-- Номер события и триггер — только у сводки «за время без связи», вместе или ни одного
-- (у строк `stale` до шага 218 их нет).
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_event_key" CHECK (
  ("serial_no" IS NULL) = ("trigger" IS NULL)
  AND ("serial_no" IS NULL OR "kind" = 'stale')
);
