-- AlterTable
ALTER TABLE "events" ADD COLUMN     "from_territory_id" INTEGER,
ADD COLUMN     "to_territory_id" INTEGER;

-- Направление — только у строк терминала; откуда ≠ куда (ADR-0025, п. 5).
-- CHECK на родителе Postgres проверяет все партиции — один проход по таблице.
ALTER TABLE "events" ADD CONSTRAINT "events_movement" CHECK (
  ("type" IS NULL OR ("from_territory_id" IS NULL AND "to_territory_id" IS NULL))
  AND (("from_territory_id" IS NULL AND "to_territory_id" IS NULL) OR "from_territory_id" IS DISTINCT FROM "to_territory_id")
);
