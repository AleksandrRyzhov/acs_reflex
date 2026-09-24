-- CreateTable
CREATE TABLE "persona_pins" (
    "id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,
    "slot" INTEGER NOT NULL DEFAULT 1,
    "cipher_nonce" BYTEA NOT NULL,
    "cipher_text" BYTEA NOT NULL,
    "cipher_tag" BYTEA NOT NULL,
    "key_id" TEXT NOT NULL,
    "lookup_hmac" TEXT NOT NULL,
    "set_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "persona_pins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "persona_pins_lookup_hmac_key" ON "persona_pins"("lookup_hmac");

-- CreateIndex
CREATE UNIQUE INDEX "persona_pins_persona_id_slot_key" ON "persona_pins"("persona_id", "slot");

-- AddForeignKey
ALTER TABLE "persona_pins" ADD CONSTRAINT "persona_pins_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ручная часть (шаг 67): Prisma не описывает CHECK.
-- Один пин на сотрудника держит БД: slot = 1 + unique (persona_id, slot) — тот же механизм, что у карт.
ALTER TABLE "persona_pins" ADD CONSTRAINT "persona_pins_single_slot" CHECK ("slot" = 1);
-- Форма шифртекста AES-256-GCM (ADR-0009): nonce 12 байт, тег 16 байт.
ALTER TABLE "persona_pins" ADD CONSTRAINT "persona_pins_nonce_length" CHECK (octet_length("cipher_nonce") = 12);
ALTER TABLE "persona_pins" ADD CONSTRAINT "persona_pins_tag_length" CHECK (octet_length("cipher_tag") = 16);
