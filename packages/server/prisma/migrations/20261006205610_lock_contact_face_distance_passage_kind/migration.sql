-- AlterTable
ALTER TABLE "device_door_settings" ADD COLUMN     "lock_contact" TEXT;

-- AlterTable
ALTER TABLE "device_settings" ADD COLUMN     "face_distance" TEXT;

-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "passage_kind" TEXT NOT NULL DEFAULT 'door';

-- Строковые перечисления — CHECK по спискам shared, как везде в схеме (ADR-0022, ADR-0024).
ALTER TABLE "devices" ADD CONSTRAINT "devices_passage_kind" CHECK ("passage_kind" IN ('door', 'turnstile'));
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_face_distance"
  CHECK ("face_distance" IN ('auto', '0.5', '1', '1.5'));
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_lock_contact"
  CHECK ("lock_contact" IN ('normallyClosed', 'normallyOpen'));

-- Варианты, которые объявляет терминал: добавились расстояние распознавания и контакт замка.
ALTER TABLE "device_capability_options" DROP CONSTRAINT "device_capability_options_value";
ALTER TABLE "device_capability_options" ADD CONSTRAINT "device_capability_options_value"
  CHECK (
    ("setting" = 'verifyMode' AND "value" IN ('face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw',
       'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'))
    OR ("setting" = 'language' AND "value" IN ('Russian', 'English', 'Kazak', 'Uzbek'))
    OR ("setting" = 'faceDistance' AND "value" IN ('auto', '0.5', '1', '1.5'))
    OR ("setting" IN ('doorSensor', 'exitButton', 'lock') AND "value" IN ('normallyClosed', 'normallyOpen'))
  );
