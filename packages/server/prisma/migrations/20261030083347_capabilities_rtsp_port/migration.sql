-- Шаг 175: порт RTSP терминала из `Security/adminAccesses` (видео для домофонии).
-- AlterTable
ALTER TABLE "device_capabilities" ADD COLUMN     "rtsp_port" INTEGER;

ALTER TABLE "device_capabilities" ADD CONSTRAINT "device_capabilities_rtsp_port" CHECK ("rtsp_port" BETWEEN 1 AND 65535);
