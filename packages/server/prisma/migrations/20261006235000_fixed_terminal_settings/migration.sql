-- Проверка дублирующихся лиц — не выбор оператора: сервер держит её включённой на каждом
-- принятом терминале (FIXED_TERMINAL_SETTINGS, ADR-0022). Колонка и вариант capabilities не нужны.
ALTER TABLE "device_settings" DROP COLUMN "face_duplicate_check";

DELETE FROM "device_capability_options" WHERE "setting" = 'face.duplicateCheck';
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
    OR ("setting" IN ('face.antiSpoofing', 'eco.enabled', 'mask.enabled') AND "value" IN ('true', 'false'))
  );
