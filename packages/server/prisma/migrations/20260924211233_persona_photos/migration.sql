-- CreateTable
CREATE TABLE "persona_photos" (
    "persona_id" UUID NOT NULL,
    "sha256" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "has_preview" BOOLEAN NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persona_photos_pkey" PRIMARY KEY ("persona_id")
);

-- CreateIndex
CREATE INDEX "persona_photos_sha256_idx" ON "persona_photos"("sha256");

-- AddForeignKey
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть (шаг 68): Prisma не описывает CHECK.
-- sha256 — имя файла на диске (ADR-0010): только 64 hex-символа в нижнем регистре,
-- иначе строка могла бы указывать на путь вне каталога фото.
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
-- Тип определяется по сигнатуре файла; других сервер не принимает.
ALTER TABLE "persona_photos" ADD CONSTRAINT "persona_photos_mime_type" CHECK ("mime_type" IN ('image/jpeg', 'image/png'));
