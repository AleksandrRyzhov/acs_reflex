-- CreateTable
CREATE TABLE "mail_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "security" TEXT NOT NULL,
    "allow_self_signed" BOOLEAN NOT NULL DEFAULT false,
    "username" TEXT,
    "password_nonce" BYTEA,
    "password_cipher" BYTEA,
    "password_tag" BYTEA,
    "password_key_id" TEXT,
    "from_address" TEXT NOT NULL,
    "from_name" TEXT NOT NULL,
    "max_per_hour" SMALLINT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by_user_id" UUID,

    CONSTRAINT "mail_settings_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Шаг 169 (ADR-0034): ограничения, которых Prisma не выражает.
-- Одна строка настроек — как telegram_bot.
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_single_row" CHECK ("id" = 1);
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_port_range" CHECK ("port" BETWEEN 1 AND 65535);
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_security_known" CHECK ("security" IN ('tls', 'starttls', 'none'));
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_max_per_hour_range" CHECK ("max_per_hour" BETWEEN 1 AND 3600);

-- Шифртекст пароля — все четыре колонки или ни одной (как telegram_bot_token_complete).
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_password_complete" CHECK (
  ("password_nonce" IS NULL AND "password_cipher" IS NULL AND "password_tag" IS NULL AND "password_key_id" IS NULL)
  OR ("password_nonce" IS NOT NULL AND "password_cipher" IS NOT NULL AND "password_tag" IS NOT NULL AND "password_key_id" IS NOT NULL)
);
-- Форма шифртекста AES-256-GCM: nonce 12 байт, тег 16 байт.
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_password_nonce_length" CHECK ("password_nonce" IS NULL OR octet_length("password_nonce") = 12);
ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_password_tag_length" CHECK ("password_tag" IS NULL OR octet_length("password_tag") = 16);
