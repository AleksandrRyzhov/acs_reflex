-- AlterTable
ALTER TABLE "notification_recipients" ADD COLUMN     "email" TEXT,
ADD COLUMN     "email_code_attempts" SMALLINT NOT NULL DEFAULT 0,
ADD COLUMN     "email_code_expires_at" TIMESTAMP(3),
ADD COLUMN     "email_code_hash" TEXT;

-- AlterTable
ALTER TABLE "notification_rules" ADD COLUMN     "email_digest_minutes" SMALLINT NOT NULL DEFAULT 5,
ADD COLUMN     "email_mode" TEXT NOT NULL DEFAULT 'digest';

-- Шаг 170 (ADR-0034 п. 1, 5): получатель-адрес почты. Ограничения, которых Prisma не выражает.
ALTER TABLE "notification_recipients" DROP CONSTRAINT "notification_recipients_channel";
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_channel" CHECK ("channel" IN ('telegram', 'email'));
ALTER TABLE "notification_recipients" DROP CONSTRAINT "notification_recipients_status";
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_status" CHECK (
  "status" IN ('unlinked', 'pendingLink', 'pendingConfirm', 'pendingCode', 'active', 'blocked', 'left')
);

-- Почта: адрес задан, колонок Telegram нет; статусы — код отправлен, активен, адреса нет;
-- хэш кода есть ровно в pendingCode и только со сроком. Хэш — SHA-256 в hex.
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_channel" CHECK (
  "channel" <> 'email' OR (
    "email" IS NOT NULL
    AND "status" IN ('pendingCode', 'active', 'blocked')
    AND "telegram_kind" IS NULL AND "chat_id" IS NULL AND "telegram_title" IS NULL
    AND "telegram_username" IS NULL AND "link_code_hash" IS NULL AND "link_code_expires_at" IS NULL
    AND "linked_at" IS NULL
  )
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_code" CHECK (
  "channel" <> 'email' OR ("status" = 'pendingCode') = ("email_code_hash" IS NOT NULL)
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_code_expires" CHECK (
  ("email_code_hash" IS NULL) = ("email_code_expires_at" IS NULL)
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_code_hex" CHECK (
  "email_code_hash" IS NULL OR "email_code_hash" ~ '^[0-9a-f]{64}$'
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_code_attempts" CHECK (
  "email_code_attempts" BETWEEN 0 AND 5
);
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_email_blank" CHECK (
  "email" IS NULL OR length(btrim("email")) > 0
);
-- Telegram: адреса и кода почты нет.
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_telegram_no_email" CHECK (
  "channel" <> 'telegram' OR ("email" IS NULL AND "email_code_hash" IS NULL)
);
-- Один адрес — один получатель, регистр не важен.
CREATE UNIQUE INDEX "notification_recipients_email_key" ON "notification_recipients" (lower("email")) WHERE "channel" = 'email';

-- Правила: как часто писать на почту.
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_email_mode" CHECK ("email_mode" IN ('immediate', 'digest'));
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_email_digest_minutes" CHECK ("email_digest_minutes" IN (5, 15, 60));

-- У правил с тревогами — письмо сразу (ADR-0034 п. 7: по умолчанию сразу для тревог).
UPDATE "notification_rules" SET "email_mode" = 'immediate'
WHERE "id" IN (
  SELECT "rule_id" FROM "notification_rule_triggers"
  WHERE "trigger" IN ('doorAlarm', 'deviceTamper', 'unknownPerson', 'emergency')
);
