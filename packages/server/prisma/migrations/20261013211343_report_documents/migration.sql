-- CreateTable
CREATE TABLE "report_documents" (
    "id" TEXT NOT NULL,
    "report_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "period_from" DATE,
    "period_to" DATE,
    "generated_at" TIMESTAMP(3) NOT NULL,
    "generated_by_user_id" UUID,
    "generated_by_name" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "page_count" INTEGER NOT NULL,
    "row_count" INTEGER NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "signature" BYTEA NOT NULL,

    CONSTRAINT "report_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "report_documents_file_sha256_key" ON "report_documents"("file_sha256");

-- Шаг 143 (ADR-0030): ограничения, которых Prisma не выражает.
-- Номер — 12 символов base32 Крокфорда, без I, L, O, U и без дефисов.
ALTER TABLE "report_documents" ADD CONSTRAINT "report_documents_id_format"
  CHECK ("id" ~ '^[0-9A-HJKMNP-TV-Z]{12}$');
-- SHA-256 файла — 64 hex-символа в нижнем регистре.
ALTER TABLE "report_documents" ADD CONSTRAINT "report_documents_file_sha256_format"
  CHECK ("file_sha256" ~ '^[0-9a-f]{64}$');
-- Подпись Ed25519 — ровно 64 байта.
ALTER TABLE "report_documents" ADD CONSTRAINT "report_documents_signature_length"
  CHECK (octet_length("signature") = 64);
ALTER TABLE "report_documents" ADD CONSTRAINT "report_documents_source_check"
  CHECK ("source" IN ('manual', 'schedule'));
-- Период — либо обе даты, либо ни одной, и не наоборот.
ALTER TABLE "report_documents" ADD CONSTRAINT "report_documents_period_check"
  CHECK (("period_from" IS NULL) = ("period_to" IS NULL) AND ("period_from" IS NULL OR "period_from" <= "period_to"));
