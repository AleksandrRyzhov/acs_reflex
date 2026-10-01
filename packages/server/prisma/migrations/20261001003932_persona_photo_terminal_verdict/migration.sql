-- AlterTable
ALTER TABLE "persona_photos" ADD COLUMN     "reject_code" TEXT,
ADD COLUMN     "reject_reason" TEXT,
ADD COLUMN     "rejected_by_device_id" UUID,
ADD COLUMN     "rejected_by_device_name" TEXT,
ADD COLUMN     "terminal_checked_at" TIMESTAMP(3),
ADD COLUMN     "terminal_verdict" TEXT NOT NULL DEFAULT 'unchecked';

-- AddForeignKey
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_rejected_by_device_id_fkey" FOREIGN KEY ("rejected_by_device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ручная часть: Prisma не описывает CHECK.
-- Значения — FACE_REJECT_REASONS и PHOTO_TERMINAL_VERDICTS в shared (persona-photo.ts).
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_terminal_verdict"
  CHECK ("terminal_verdict" IN ('unchecked', 'accepted', 'rejected'));
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_reject_reason"
  CHECK ("reject_reason" IN ('noFace', 'poorQuality', 'unreadable', 'tooLarge', 'other'));
-- Время приговора есть ровно у вынесенного приговора.
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_terminal_checked_at"
  CHECK (("terminal_verdict" = 'unchecked') = ("terminal_checked_at" IS NULL));
-- У отказа есть причина и имя терминала: «не подошло» без них оператору ничего не скажет.
-- rejected_by_device_id может быть NULL: устройство удалили (SET NULL), снимок имени остаётся;
-- reject_code — NULL, если терминал кода не дал.
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_rejection_details"
  CHECK ("terminal_verdict" <> 'rejected' OR ("reject_reason" IS NOT NULL AND "rejected_by_device_name" IS NOT NULL));
-- У остальных приговоров подробностей отказа нет вовсе.
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_rejection_only"
  CHECK ("terminal_verdict" = 'rejected' OR (
    "reject_reason" IS NULL AND "reject_code" IS NULL
    AND "rejected_by_device_id" IS NULL AND "rejected_by_device_name" IS NULL
  ));
