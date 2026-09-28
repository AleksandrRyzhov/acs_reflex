-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "adoption_state" TEXT NOT NULL DEFAULT 'new',
ADD COLUMN     "direction" TEXT,
ADD COLUMN     "enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "firmware_version" TEXT,
ADD COLUMN     "host" TEXT,
ADD COLUMN     "login" TEXT,
ADD COLUMN     "mac_address" TEXT,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "password_cipher" BYTEA,
ADD COLUMN     "password_key_id" TEXT,
ADD COLUMN     "password_nonce" BYTEA,
ADD COLUMN     "password_tag" BYTEA,
ADD COLUMN     "port" INTEGER,
ADD COLUMN     "scheme" TEXT NOT NULL DEFAULT 'https',
ADD COLUMN     "serial_number" TEXT,
ADD COLUMN     "tls_certificate_pem" TEXT;

-- CreateTable
CREATE TABLE "device_capabilities" (
    "device_id" UUID NOT NULL,
    "firmware_version" TEXT NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "max_persons" INTEGER,
    "max_cards" INTEGER,
    "max_faces" INTEGER,
    "max_cards_per_person" INTEGER,
    "template_no_first" INTEGER,
    "template_no_last" INTEGER,
    "employee_no_max_length" INTEGER,
    "name_max_bytes" INTEGER,
    "valid_min_date" DATE,
    "valid_max_date" DATE,
    "face_max_bytes" INTEGER,
    "event_page_size" INTEGER,
    "supports_serial_no_search" BOOLEAN,
    "supports_subscribe_event" BOOLEAN,
    "subscribe_slots" INTEGER,
    "supports_capture_face" BOOLEAN,
    "supports_capture_card" BOOLEAN,
    "supports_manual_time" BOOLEAN,
    "supports_ntp_time" BOOLEAN,
    "door_open_duration_min" INTEGER,
    "door_open_duration_max" INTEGER,
    "door_alarm_timeout_min" INTEGER,
    "door_alarm_timeout_max" INTEGER,

    CONSTRAINT "device_capabilities_pkey" PRIMARY KEY ("device_id")
);

-- AddForeignKey
ALTER TABLE "device_capabilities" ADD CONSTRAINT "device_capabilities_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть (шаг 90): Prisma не описывает CHECK и частичные индексы.
-- Устройства этапа 1 получают host = NULL — «не настроено» (stage2-devices.md, «Модель данных»).

-- Одно физическое устройство нельзя завести дважды. Частичный индекс: серийный номер
-- известен только после первого подключения, а ненастроенных устройств может быть много.
CREATE UNIQUE INDEX "devices_serial_number_key" ON "devices"("serial_number") WHERE "serial_number" IS NOT NULL;

ALTER TABLE "devices" ADD CONSTRAINT "devices_scheme" CHECK ("scheme" IN ('http', 'https'));
ALTER TABLE "devices" ADD CONSTRAINT "devices_port_range" CHECK ("port" IS NULL OR "port" BETWEEN 1 AND 65535);
ALTER TABLE "devices" ADD CONSTRAINT "devices_adoption_state" CHECK ("adoption_state" IN ('new', 'adopted', 'replaced'));
ALTER TABLE "devices" ADD CONSTRAINT "devices_direction" CHECK ("direction" IS NULL OR "direction" IN ('in', 'out'));

-- Шифртекст пароля — все четыре колонки или ни одной: половина шифра не расшифруется,
-- а «пароль задан» без ключа ввёл бы оператора в заблуждение.
ALTER TABLE "devices" ADD CONSTRAINT "devices_password_complete" CHECK (
  ("password_nonce" IS NULL AND "password_cipher" IS NULL AND "password_tag" IS NULL AND "password_key_id" IS NULL)
  OR ("password_nonce" IS NOT NULL AND "password_cipher" IS NOT NULL AND "password_tag" IS NOT NULL AND "password_key_id" IS NOT NULL)
);
-- Форма шифртекста AES-256-GCM: nonce 12 байт, тег 16 байт (как у persona_pins).
ALTER TABLE "devices" ADD CONSTRAINT "devices_password_nonce_length" CHECK ("password_nonce" IS NULL OR octet_length("password_nonce") = 12);
ALTER TABLE "devices" ADD CONSTRAINT "devices_password_tag_length" CHECK ("password_tag" IS NULL OR octet_length("password_tag") = 16);
