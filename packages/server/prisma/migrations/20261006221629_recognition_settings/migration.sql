-- AlterTable
ALTER TABLE "device_settings" ADD COLUMN     "eco_change_threshold" INTEGER,
ADD COLUMN     "eco_enabled" BOOLEAN,
ADD COLUMN     "eco_mask_match_threshold_1" INTEGER,
ADD COLUMN     "eco_mask_match_threshold_n" INTEGER,
ADD COLUMN     "eco_match_threshold_1" INTEGER,
ADD COLUMN     "eco_match_threshold_n" INTEGER,
ADD COLUMN     "face_anti_spoofing" BOOLEAN,
ADD COLUMN     "face_anti_spoofing_level" TEXT,
ADD COLUMN     "face_duplicate_check" BOOLEAN,
ADD COLUMN     "face_match_threshold_1" INTEGER,
ADD COLUMN     "face_match_threshold_n" INTEGER,
ADD COLUMN     "face_pitch" INTEGER,
ADD COLUMN     "face_quality_score" INTEGER,
ADD COLUMN     "face_quality_threshold_1" INTEGER,
ADD COLUMN     "face_recognition_timeout" INTEGER,
ADD COLUMN     "face_yaw" INTEGER,
ADD COLUMN     "mask_enabled" BOOLEAN,
ADD COLUMN     "mask_match_threshold_1" INTEGER,
ADD COLUMN     "mask_match_threshold_n" INTEGER,
ADD COLUMN     "mask_no_mask_strategy" TEXT;

-- CreateTable
CREATE TABLE "device_capability_ranges" (
    "device_id" UUID NOT NULL,
    "setting" TEXT NOT NULL,
    "min_value" INTEGER NOT NULL,
    "max_value" INTEGER NOT NULL,

    CONSTRAINT "device_capability_ranges_pkey" PRIMARY KEY ("device_id","setting")
);

-- AddForeignKey
ALTER TABLE "device_capability_ranges" ADD CONSTRAINT "device_capability_ranges_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device_capabilities"("device_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть: Prisma не описывает CHECK. Списки — из shared (RECOGNITION_*, ADR-0022).
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_face_anti_spoofing_level"
  CHECK ("face_anti_spoofing_level" IN ('general', 'enhancive', 'professional'));
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_mask_no_mask_strategy"
  CHECK ("mask_no_mask_strategy" IN ('noTipsAndOpenDoor', 'tipsAndOpenDoor', 'tipsAndNotOpenDoor'));
-- Верхние пределы — терминала (capabilities), здесь только «не отрицательное».
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_recognition_numbers" CHECK (
  "face_pitch" >= 0 AND "face_yaw" >= 0 AND "face_quality_score" >= 0 AND "face_quality_threshold_1" >= 0
  AND "face_match_threshold_1" >= 0 AND "face_match_threshold_n" >= 0 AND "face_recognition_timeout" >= 0
  AND "eco_change_threshold" >= 0 AND "eco_match_threshold_1" >= 0 AND "eco_match_threshold_n" >= 0
  AND "eco_mask_match_threshold_1" >= 0 AND "eco_mask_match_threshold_n" >= 0
  AND "mask_match_threshold_1" >= 0 AND "mask_match_threshold_n" >= 0
);

ALTER TABLE "device_capability_ranges" ADD CONSTRAINT "device_capability_ranges_setting" CHECK ("setting" IN (
  'face.pitch', 'face.yaw', 'face.qualityScore', 'face.qualityThreshold1', 'face.matchThreshold1',
  'face.matchThresholdN', 'face.recognitionTimeout', 'eco.changeThreshold', 'eco.matchThreshold1',
  'eco.matchThresholdN', 'eco.maskMatchThreshold1', 'eco.maskMatchThresholdN', 'mask.matchThreshold1',
  'mask.matchThresholdN'
));
ALTER TABLE "device_capability_ranges" ADD CONSTRAINT "device_capability_ranges_bounds"
  CHECK ("min_value" >= 0 AND "max_value" >= "min_value");

-- Варианты, которые объявляет терминал: добавились распознавание, эко-режим и маска.
ALTER TABLE "device_capability_options" DROP CONSTRAINT "device_capability_options_value";
ALTER TABLE "device_capability_options" ADD CONSTRAINT "device_capability_options_value"
  CHECK (
    ("setting" = 'verifyMode' AND "value" IN ('face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw',
       'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'))
    OR ("setting" = 'language' AND "value" IN ('Russian', 'English', 'Kazak', 'Uzbek'))
    OR ("setting" = 'faceDistance' AND "value" IN ('auto', '0.5', '1', '1.5'))
    OR ("setting" IN ('doorSensor', 'exitButton', 'lock') AND "value" IN ('normallyClosed', 'normallyOpen'))
    OR ("setting" = 'face.antiSpoofingLevel' AND "value" IN ('general', 'enhancive', 'professional'))
    OR ("setting" = 'mask.noMaskStrategy' AND "value" IN ('noTipsAndOpenDoor', 'tipsAndOpenDoor', 'tipsAndNotOpenDoor'))
    OR ("setting" IN ('face.antiSpoofing', 'face.duplicateCheck', 'eco.enabled', 'mask.enabled') AND "value" IN ('true', 'false'))
  );
