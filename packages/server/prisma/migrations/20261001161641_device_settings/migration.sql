-- AlterTable
ALTER TABLE "device_capabilities" ADD COLUMN     "read_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "supports_show_name" BOOLEAN;

-- CreateTable
CREATE TABLE "device_capability_options" (
    "device_id" UUID NOT NULL,
    "setting" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "device_capability_options_pkey" PRIMARY KEY ("device_id","setting","value")
);

-- CreateTable
CREATE TABLE "device_settings" (
    "device_id" UUID NOT NULL,
    "show_name" BOOLEAN,
    "verify_mode" TEXT,
    "language" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_settings_pkey" PRIMARY KEY ("device_id")
);

-- CreateTable
CREATE TABLE "device_door_settings" (
    "device_id" UUID NOT NULL,
    "door_no" INTEGER NOT NULL,
    "open_duration" INTEGER,
    "alarm_timeout" INTEGER,
    "door_sensor" TEXT,
    "exit_button" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_door_settings_pkey" PRIMARY KEY ("device_id","door_no")
);

-- AddForeignKey
ALTER TABLE "device_capability_options" ADD CONSTRAINT "device_capability_options_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device_capabilities"("device_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть: Prisma не описывает CHECK.
-- Значения — DEVICE_VERIFY_MODES, DEVICE_LANGUAGES и DOOR_CONTACT_TYPES в shared (device-settings.ts).
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_verify_mode"
  CHECK ("verify_mode" IN ('face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw', 'cardOrfaceOrPw',
                           'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'));
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_language"
  CHECK ("language" IN ('Russian', 'English', 'Kazak', 'Uzbek'));

ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_door_no" CHECK ("door_no" >= 1);
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_open_duration" CHECK ("open_duration" >= 1);
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_alarm_timeout" CHECK ("alarm_timeout" >= 0);
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_door_sensor"
  CHECK ("door_sensor" IN ('normallyClosed', 'normallyOpen'));
ALTER TABLE "device_door_settings" ADD CONSTRAINT "device_door_settings_exit_button"
  CHECK ("exit_button" IN ('normallyClosed', 'normallyOpen'));

ALTER TABLE "device_capability_options" ADD CONSTRAINT "device_capability_options_value"
  CHECK (
    ("setting" = 'verifyMode' AND "value" IN ('face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw',
       'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'))
    OR ("setting" = 'language' AND "value" IN ('Russian', 'English', 'Kazak', 'Uzbek'))
    OR ("setting" IN ('doorSensor', 'exitButton') AND "value" IN ('normallyClosed', 'normallyOpen'))
  );
