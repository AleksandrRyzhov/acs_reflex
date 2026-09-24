-- CreateTable
CREATE TABLE "persona_plates" (
    "id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "original_number" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persona_plates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "persona_plates_number_key" ON "persona_plates"("number");

-- CreateIndex
CREATE UNIQUE INDEX "persona_plates_persona_id_slot_key" ON "persona_plates"("persona_id", "slot");

-- AddForeignKey
ALTER TABLE "persona_plates" ADD CONSTRAINT "persona_plates_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть (шаг 66): Prisma не описывает CHECK.
-- Лимит 5 автономеров держит БД: slot 1..5 + unique (persona_id, slot) — без COUNT в коде и без гонок.
ALTER TABLE "persona_plates" ADD CONSTRAINT "persona_plates_slot_range" CHECK ("slot" BETWEEN 1 AND 5);
-- Только нормальная форма (normalizePlateNumber в shared): латиница в верхнем регистре и цифры.
-- Кириллица или строчные буквы здесь означали бы, что уникальный индекс не поймает двойник номера.
ALTER TABLE "persona_plates" ADD CONSTRAINT "persona_plates_number_format" CHECK ("number" ~ '^[A-Z0-9]{3,12}$');
