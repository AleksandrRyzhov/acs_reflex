-- AlterTable
ALTER TABLE "persona_changes" ADD COLUMN     "email_after" TEXT,
ADD COLUMN     "email_before" TEXT,
ADD COLUMN     "telegram_after" TEXT,
ADD COLUMN     "telegram_before" TEXT;

-- AlterTable
ALTER TABLE "personas" ADD COLUMN     "email" TEXT,
ADD COLUMN     "telegram" TEXT;
