-- Удалённые устройства (шаг 221, ADR-0044, п. 14): строка пишется при удалении
-- устройства и не меняется. FK на devices нет — устройства уже нет.
-- CreateTable
CREATE TABLE "device_retirements" (
    "id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "catalog_model" TEXT NOT NULL,
    "serial_number" TEXT,
    "mac_address" TEXT,
    "last_serial_no" BIGINT,
    "last_event_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_retirements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_retirements_serial_number_idx" ON "device_retirements"("serial_number");
