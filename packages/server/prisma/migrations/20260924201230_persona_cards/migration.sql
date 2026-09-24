-- CreateTable
CREATE TABLE "persona_cards" (
    "id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persona_cards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "persona_cards_number_key" ON "persona_cards"("number");

-- CreateIndex
CREATE UNIQUE INDEX "persona_cards_persona_id_slot_key" ON "persona_cards"("persona_id", "slot");

-- AddForeignKey
ALTER TABLE "persona_cards" ADD CONSTRAINT "persona_cards_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть (шаг 65): Prisma не описывает CHECK.
-- Лимит 5 карт держит БД: slot 1..5 + unique (persona_id, slot) — без COUNT в коде и без гонок.
ALTER TABLE "persona_cards" ADD CONSTRAINT "persona_cards_slot_range" CHECK ("slot" BETWEEN 1 AND 5);
-- Номер — только цифры, как отдаёт считыватель; ведущие нули значимы, поэтому TEXT.
ALTER TABLE "persona_cards" ADD CONSTRAINT "persona_cards_number_format" CHECK ("number" ~ '^[0-9]{1,20}$');
