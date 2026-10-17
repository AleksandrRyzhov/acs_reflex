-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "priority" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "late" BOOLEAN NOT NULL,
    "trigger" TEXT,
    "source_kind" TEXT NOT NULL,
    "source_id" TEXT,
    "source_label" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "photo_device_id" UUID,
    "photo_serial_no" BIGINT,
    "photo_device_time" TIMESTAMP(3),
    "document_id" UUID,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_outbox_lines" (
    "outbox_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "notification_outbox_lines_pkey" PRIMARY KEY ("outbox_id","position")
);

-- CreateTable
CREATE TABLE "notification_outbox_documents" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "verification_number" TEXT,
    "verification_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_outbox_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_outbox_recipient_id_idx" ON "notification_outbox"("recipient_id");

-- CreateIndex
CREATE INDEX "notification_outbox_document_id_idx" ON "notification_outbox"("document_id");

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "notification_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "notification_outbox_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_outbox_lines" ADD CONSTRAINT "notification_outbox_lines_outbox_id_fkey" FOREIGN KEY ("outbox_id") REFERENCES "notification_outbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 183 (ADR-0035): неотправленное сообщение рассылки. Ограничения, которых Prisma не выражает.
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_priority" CHECK ("priority" IN ('alarm', 'normal', 'bulk'));
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_source_kind" CHECK (
  "source_kind" IN ('rule', 'delivery', 'system', 'test')
);
-- Ключ кадра — все три колонки или ни одной.
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_photo_key" CHECK (
  ("photo_device_id" IS NULL) = ("photo_serial_no" IS NULL)
  AND ("photo_device_id" IS NULL) = ("photo_device_time" IS NULL)
);
ALTER TABLE "notification_outbox_lines" ADD CONSTRAINT "notification_outbox_lines_position" CHECK ("position" >= 0);
-- Адрес проверки подлинности — только при номере документа.
ALTER TABLE "notification_outbox_documents" ADD CONSTRAINT "notification_outbox_documents_verification" CHECK (
  "verification_url" IS NULL OR "verification_number" IS NOT NULL
);
