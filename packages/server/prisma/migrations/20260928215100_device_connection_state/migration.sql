-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "auth_failed_at" TIMESTAMP(3),
ADD COLUMN     "connection_lost_at" TIMESTAMP(3);
