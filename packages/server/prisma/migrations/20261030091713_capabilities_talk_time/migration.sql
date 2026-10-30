-- Шаг 176: предел разговора терминала (`VideoIntercom/operationTime`, `talkTime`, секунды).
-- AlterTable
ALTER TABLE "device_capabilities" ADD COLUMN     "talk_time_seconds" INTEGER;

ALTER TABLE "device_capabilities" ADD CONSTRAINT "device_capabilities_talk_time_seconds" CHECK ("talk_time_seconds" BETWEEN 1 AND 3600);
