-- Справочник номеров на терминале (шаг 214): хеш желаемого списка, не сами номера.
-- Строка пишется только после успешной заливки. Повтор без изменений базу не трогает.

CREATE TABLE "intercom_device_phonebook" (
    "device_id" UUID NOT NULL,
    "hash" CHAR(64) NOT NULL,
    "applied_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intercom_device_phonebook_pkey" PRIMARY KEY ("device_id")
);

ALTER TABLE "intercom_device_phonebook"
  ADD CONSTRAINT "intercom_device_phonebook_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "intercom_device_phonebook"
  ADD CONSTRAINT "intercom_device_phonebook_hash_hex"
  CHECK (hash ~ '^[0-9a-f]{64}$');
