-- Код первичной настройки (аудит 2026-10): хранится только SHA-256 кода.
ALTER TABLE "licenses" ADD COLUMN "setup_code_hash" TEXT;

-- Хэш — 64 hex-символа в нижнем регистре или ничего.
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_setup_code_hash_format"
  CHECK ("setup_code_hash" IS NULL OR "setup_code_hash" ~ '^[0-9a-f]{64}$');
