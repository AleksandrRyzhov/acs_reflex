-- CreateTable
CREATE TABLE "persona_photo_discards" (
    "persona_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "code" TEXT,
    "device_id" UUID,
    "device_name" TEXT NOT NULL,
    "discarded_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "persona_photo_discards_pkey" PRIMARY KEY ("persona_id")
);

-- CreateIndex
CREATE INDEX "persona_photo_discards_discarded_at_idx" ON "persona_photo_discards"("discarded_at");

-- AddForeignKey
ALTER TABLE "persona_photo_discards" ADD CONSTRAINT "persona_photo_discards_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "persona_photo_discards" ADD CONSTRAINT "persona_photo_discards_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Ручная часть: Prisma не описывает CHECK.
-- Фото удаляется только при явном отказе — FACE_DISCARD_REASONS в shared (persona-photo.ts).
ALTER TABLE "persona_photo_discards" ADD CONSTRAINT "persona_photo_discards_reason"
  CHECK ("reason" IN ('noFace', 'poorQuality'));
