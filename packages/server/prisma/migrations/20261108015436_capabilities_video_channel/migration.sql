-- Канал видео домофонии из Streaming/channels (шаг 217). Строки перечитываются при подключении (CAPABILITIES_READ_VERSION 8).

ALTER TABLE "device_capabilities" ADD COLUMN     "video_channel" INTEGER;

ALTER TABLE "device_capabilities" ADD CONSTRAINT "device_capabilities_video_channel" CHECK ("video_channel" BETWEEN 1 AND 65535);
