-- CreateTable
CREATE TABLE "telegram_bot" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "token_nonce" BYTEA,
    "token_cipher" BYTEA,
    "token_tag" BYTEA,
    "token_key_id" TEXT,
    "bot_id" BIGINT,
    "bot_username" TEXT,
    "proxy_nonce" BYTEA,
    "proxy_cipher" BYTEA,
    "proxy_tag" BYTEA,
    "proxy_key_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by_user_id" UUID,

    CONSTRAINT "telegram_bot_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Шаг 159 (ADR-0032): ограничения, которых Prisma не выражает.
-- Одна строка настроек — как licenses.
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_single_row" CHECK ("id" = 1);

-- Шифртекст токена и прокси — все четыре колонки или ни одной (как devices_password_complete):
-- половина шифра не расшифруется, а «токен задан» без ключа ввёл бы в заблуждение.
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_token_complete" CHECK (
  ("token_nonce" IS NULL AND "token_cipher" IS NULL AND "token_tag" IS NULL AND "token_key_id" IS NULL)
  OR ("token_nonce" IS NOT NULL AND "token_cipher" IS NOT NULL AND "token_tag" IS NOT NULL AND "token_key_id" IS NOT NULL)
);
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_proxy_complete" CHECK (
  ("proxy_nonce" IS NULL AND "proxy_cipher" IS NULL AND "proxy_tag" IS NULL AND "proxy_key_id" IS NULL)
  OR ("proxy_nonce" IS NOT NULL AND "proxy_cipher" IS NOT NULL AND "proxy_tag" IS NOT NULL AND "proxy_key_id" IS NOT NULL)
);
-- Форма шифртекста AES-256-GCM: nonce 12 байт, тег 16 байт.
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_token_nonce_length" CHECK ("token_nonce" IS NULL OR octet_length("token_nonce") = 12);
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_token_tag_length" CHECK ("token_tag" IS NULL OR octet_length("token_tag") = 16);
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_proxy_nonce_length" CHECK ("proxy_nonce" IS NULL OR octet_length("proxy_nonce") = 12);
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_proxy_tag_length" CHECK ("proxy_tag" IS NULL OR octet_length("proxy_tag") = 16);

-- Включённый бот без токена работать не может.
ALTER TABLE "telegram_bot" ADD CONSTRAINT "telegram_bot_enabled_needs_token" CHECK (NOT "enabled" OR "token_cipher" IS NOT NULL);
