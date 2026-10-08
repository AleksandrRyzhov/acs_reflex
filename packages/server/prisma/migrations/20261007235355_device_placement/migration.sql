-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "button_direction" TEXT,
ADD COLUMN     "outer_territory_id" INTEGER,
ADD COLUMN     "terminal_direction" TEXT,
ADD COLUMN     "territory_id" INTEGER;

-- CreateIndex
CREATE INDEX "devices_territory_id_idx" ON "devices"("territory_id");

-- CreateIndex
CREATE INDEX "devices_outer_territory_id_idx" ON "devices"("outer_territory_id");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_outer_territory_id_fkey" FOREIGN KEY ("outer_territory_id") REFERENCES "territories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Размещение двери (ADR-0025, п. 4): без зоны нет ни второй стороны, ни направлений;
-- вторая сторона не совпадает с зоной; направления — только in / out.
ALTER TABLE "devices" ADD CONSTRAINT "devices_placement" CHECK (
  ("territory_id" IS NOT NULL OR ("outer_territory_id" IS NULL AND "terminal_direction" IS NULL AND "button_direction" IS NULL))
  AND ("outer_territory_id" IS NULL OR "outer_territory_id" <> "territory_id")
  AND ("terminal_direction" IS NULL OR "terminal_direction" IN ('in', 'out'))
  AND ("button_direction" IS NULL OR "button_direction" IN ('in', 'out'))
);
