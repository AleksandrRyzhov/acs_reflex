-- Направление проходов (in/out) больше не хранится: ни в устройстве, ни в событиях
-- терминала — будет сделано иначе.
--
-- Написано руками (ADR-0008, ADR-0023): "events" партиционирована, DROP COLUMN на
-- родителе Postgres применяет ко всем партициям сам. CHECK-ограничения
-- снимаются вместе с колонкой — явно, чтобы было видно, что их больше нет.

-- AlterTable
ALTER TABLE "devices" DROP CONSTRAINT IF EXISTS "devices_direction";
ALTER TABLE "devices" DROP COLUMN "direction";

-- AlterTable
ALTER TABLE "events" DROP CONSTRAINT IF EXISTS "events_direction";
ALTER TABLE "events" DROP COLUMN "direction";
