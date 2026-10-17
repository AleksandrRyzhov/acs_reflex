-- CreateTable
CREATE TABLE "notification_fold_items" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "rule_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "device_id" UUID,
    "device_name" TEXT,
    "due_at" TIMESTAMP(3) NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "priority" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "door" TEXT,
    "direction" TEXT,
    "passage_like" BOOLEAN NOT NULL,
    "photo_device_id" UUID,
    "photo_serial_no" BIGINT,
    "photo_device_time" TIMESTAMP(3),
    "outbox_id" UUID,

    CONSTRAINT "notification_fold_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_fold_items_rule_id_idx" ON "notification_fold_items"("rule_id");

-- CreateIndex
CREATE INDEX "notification_fold_items_recipient_id_idx" ON "notification_fold_items"("recipient_id");

-- CreateIndex
CREATE INDEX "notification_fold_items_outbox_id_idx" ON "notification_fold_items"("outbox_id");

-- AddForeignKey
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "notification_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_outbox_id_fkey" FOREIGN KEY ("outbox_id") REFERENCES "notification_outbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 189 (ADR-0035, п. 9): накопленное для сводок. Ограничения, которых Prisma не выражает.
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_kind" CHECK ("kind" IN ('digest', 'burst', 'stale'));
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_priority" CHECK ("priority" IN ('alarm', 'normal', 'bulk'));
-- Устройство — ключ сводки «за время без связи» и только её.
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_device" CHECK (
  ("device_id" IS NOT NULL) = ("kind" = 'stale')
);
-- Ключ кадра — все три колонки или ни одной.
ALTER TABLE "notification_fold_items" ADD CONSTRAINT "notification_fold_items_photo_key" CHECK (
  ("photo_device_id" IS NULL) = ("photo_serial_no" IS NULL)
  AND ("photo_device_id" IS NULL) = ("photo_device_time" IS NULL)
);
