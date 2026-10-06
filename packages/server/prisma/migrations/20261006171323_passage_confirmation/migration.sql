-- Фиксация прохода по датчику двери (ADR-0024). Без FK на events и devices:
-- итог живёт столько же, сколько проход (ADR-0023, п. 6).

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "passage_confirmation" TEXT NOT NULL DEFAULT 'presentation',
ADD COLUMN     "passage_confirmation_since" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "passage_outcomes" (
    "device_id" UUID NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "serial_no" BIGINT NOT NULL,
    "outcome" TEXT NOT NULL,
    "door_occurred_at" TIMESTAMP(3),
    "door_serial_no" BIGINT,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "passage_outcomes_pkey" PRIMARY KEY ("occurred_at","device_id","serial_no")
);

-- CreateIndex
CREATE UNIQUE INDEX "passage_outcomes_device_id_door_occurred_at_door_serial_no_key" ON "passage_outcomes"("device_id", "door_occurred_at", "door_serial_no");

-- Строковые перечисления и согласованность — CHECK, как везде в схеме (ADR-0024).
ALTER TABLE "devices" ADD CONSTRAINT "devices_passage_confirmation"
  CHECK ("passage_confirmation" IN ('presentation', 'doorSensor'));
-- Момент включения задан ровно у режима по датчику: от него считаются сопоставляемые проходы.
ALTER TABLE "devices" ADD CONSTRAINT "devices_passage_confirmation_since"
  CHECK (("passage_confirmation" = 'doorSensor') = ("passage_confirmation_since" IS NOT NULL));

ALTER TABLE "passage_outcomes" ADD CONSTRAINT "passage_outcomes_outcome"
  CHECK ("outcome" IN ('confirmed', 'abandoned'));
-- Подтверждённый проход ссылается на открытие двери, отказ — нет.
ALTER TABLE "passage_outcomes" ADD CONSTRAINT "passage_outcomes_door"
  CHECK (
    ("outcome" = 'confirmed') = ("door_occurred_at" IS NOT NULL)
    AND ("door_occurred_at" IS NULL) = ("door_serial_no" IS NULL)
  );
