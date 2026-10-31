-- Модель справочника устройств (шаг 230, ADR-0046, п. 5). Существующие
-- устройства — единственная модель заказчика. DEFAULT только на время
-- заполнения: у новой строки модель задаётся явно. CHECK нет: новая модель —
-- выпуск без миграции, ключ проверяет код.
ALTER TABLE "devices" ADD COLUMN "catalog_model" TEXT NOT NULL DEFAULT 'iflow.f-kd-3323pmc';
ALTER TABLE "devices" ALTER COLUMN "catalog_model" DROP DEFAULT;
