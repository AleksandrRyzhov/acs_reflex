-- CreateTable
CREATE TABLE "notification_recipients" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "user_id" UUID,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by_user_id" UUID,
    "telegram_kind" TEXT,
    "chat_id" BIGINT,
    "telegram_title" TEXT,
    "telegram_username" TEXT,
    "link_code_hash" TEXT,
    "link_code_expires_at" TIMESTAMP(3),
    "linked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_recipients_name_key" ON "notification_recipients"("name");

-- CreateIndex
CREATE UNIQUE INDEX "notification_recipients_chat_id_key" ON "notification_recipients"("chat_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_recipients_link_code_hash_key" ON "notification_recipients"("link_code_hash");

-- AddForeignKey
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_confirmed_by_user_id_fkey" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Шаг 160 (ADR-0032 п. 3, ADR-0034 п. 1): ограничения, которых Prisma не выражает.
-- Каналы и статусы — списком; шаг 170 добавит 'email' и 'pendingCode'.
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_channel" CHECK ("channel" IN ('telegram'));
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_status" CHECK (
  "status" IN ('unlinked', 'pendingLink', 'pendingConfirm', 'active', 'blocked', 'left')
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_name_not_blank" CHECK (length(btrim("name")) > 0);

-- Telegram: вид чата задан; код есть ровно в pendingLink и только со сроком;
-- чата нет ровно в unlinked и pendingLink. Код — SHA-256 в hex.
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_telegram_kind" CHECK (
  "channel" <> 'telegram' OR "telegram_kind" IN ('private', 'group')
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_telegram_link_code" CHECK (
  "channel" <> 'telegram' OR ("status" = 'pendingLink') = ("link_code_hash" IS NOT NULL)
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_telegram_chat" CHECK (
  "channel" <> 'telegram' OR ("status" IN ('unlinked', 'pendingLink')) = ("chat_id" IS NULL)
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_link_code_expires" CHECK (
  ("link_code_hash" IS NULL) = ("link_code_expires_at" IS NULL)
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_link_code_hex" CHECK (
  "link_code_hash" IS NULL OR "link_code_hash" ~ '^[0-9a-f]{64}$'
);
