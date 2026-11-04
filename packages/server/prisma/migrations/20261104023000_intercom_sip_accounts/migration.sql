-- CreateTable
CREATE TABLE "intercom_sip_accounts" (
    "device_id" UUID NOT NULL,
    "username" VARCHAR(32) NOT NULL,
    "password_nonce" BYTEA NOT NULL,
    "password_cipher" BYTEA NOT NULL,
    "password_tag" BYTEA NOT NULL,
    "password_key_id" TEXT NOT NULL,

    CONSTRAINT "intercom_sip_accounts_pkey" PRIMARY KEY ("device_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "intercom_sip_accounts_username_key" ON "intercom_sip_accounts"("username");

-- AddForeignKey
ALTER TABLE "intercom_sip_accounts" ADD CONSTRAINT "intercom_sip_accounts_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Форма шифртекста AES-256-GCM: nonce 12 байт, тег 16 байт (как у пароля устройства).
-- Все четыре колонки обязательны, поэтому проверка «все или ничего» не нужна.
ALTER TABLE "intercom_sip_accounts" ADD CONSTRAINT "intercom_sip_accounts_password_nonce_length" CHECK (octet_length("password_nonce") = 12);
ALTER TABLE "intercom_sip_accounts" ADD CONSTRAINT "intercom_sip_accounts_password_tag_length" CHECK (octet_length("password_tag") = 16);
