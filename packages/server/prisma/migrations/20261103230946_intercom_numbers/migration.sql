-- CreateTable
CREATE TABLE "intercom_numbers" (
    "id" UUID NOT NULL,
    "number" VARCHAR(4) NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "can_open_door" BOOLEAN NOT NULL DEFAULT false,
    "all_terminals" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intercom_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intercom_number_recipients" (
    "number_id" UUID NOT NULL,
    "slot" SMALLINT NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "intercom_number_recipients_pkey" PRIMARY KEY ("number_id","slot")
);

-- CreateTable
CREATE TABLE "intercom_number_devices" (
    "number_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,

    CONSTRAINT "intercom_number_devices_pkey" PRIMARY KEY ("number_id","device_id")
);

-- CreateTable
CREATE TABLE "intercom_number_territories" (
    "number_id" UUID NOT NULL,
    "territory_id" INTEGER NOT NULL,

    CONSTRAINT "intercom_number_territories_pkey" PRIMARY KEY ("number_id","territory_id")
);

-- CreateTable
CREATE TABLE "intercom_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "center_number_id" UUID,

    CONSTRAINT "intercom_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intercom_device_settings" (
    "device_id" UUID NOT NULL,
    "center_number_id" UUID,

    CONSTRAINT "intercom_device_settings_pkey" PRIMARY KEY ("device_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "intercom_numbers_number_key" ON "intercom_numbers"("number");

-- CreateIndex
CREATE INDEX "intercom_number_recipients_user_id_idx" ON "intercom_number_recipients"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "intercom_number_recipients_number_id_user_id_key" ON "intercom_number_recipients"("number_id", "user_id");

-- CreateIndex
CREATE INDEX "intercom_number_devices_device_id_idx" ON "intercom_number_devices"("device_id");

-- CreateIndex
CREATE INDEX "intercom_number_territories_territory_id_idx" ON "intercom_number_territories"("territory_id");

-- CreateIndex
CREATE INDEX "intercom_device_settings_center_number_id_idx" ON "intercom_device_settings"("center_number_id");

-- AddForeignKey
ALTER TABLE "intercom_number_recipients" ADD CONSTRAINT "intercom_number_recipients_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "intercom_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_number_recipients" ADD CONSTRAINT "intercom_number_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_number_devices" ADD CONSTRAINT "intercom_number_devices_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "intercom_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_number_devices" ADD CONSTRAINT "intercom_number_devices_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_number_territories" ADD CONSTRAINT "intercom_number_territories_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "intercom_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_number_territories" ADD CONSTRAINT "intercom_number_territories_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_settings" ADD CONSTRAINT "intercom_settings_center_number_id_fkey" FOREIGN KEY ("center_number_id") REFERENCES "intercom_numbers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_device_settings" ADD CONSTRAINT "intercom_device_settings_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercom_device_settings" ADD CONSTRAINT "intercom_device_settings_center_number_id_fkey" FOREIGN KEY ("center_number_id") REFERENCES "intercom_numbers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Шаг 211: ограничения, которых Prisma не выражает.
-- Номер — 1–4 цифры без ведущего нуля и не «0»: терминал хранит 05 как 5 и 0 не принимает (шаг 210).
ALTER TABLE "intercom_numbers" ADD CONSTRAINT "intercom_numbers_number_format" CHECK ("number" ~ '^[1-9][0-9]{0,3}$');
ALTER TABLE "intercom_numbers" ADD CONSTRAINT "intercom_numbers_name_trimmed" CHECK (length(trim("name")) BETWEEN 1 AND 64);
ALTER TABLE "intercom_number_recipients" ADD CONSTRAINT "intercom_number_recipients_slot" CHECK ("slot" BETWEEN 1 AND 16);
ALTER TABLE "intercom_settings" ADD CONSTRAINT "intercom_settings_single_row" CHECK ("id" = 1);

-- Одна строка общей настройки. Пустой center — кнопка «Центр» не назначена.
INSERT INTO "intercom_settings" ("id", "center_number_id") VALUES (1, NULL);
