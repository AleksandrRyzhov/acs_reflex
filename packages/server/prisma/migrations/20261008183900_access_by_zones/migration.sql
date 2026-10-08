-- Доступ по зонам (шаг 137, ADR-0026). Порядок — руками: Prisma сгенерировала
-- DROP TABLE "access_group_items" первым, а строки групп переносятся из неё.
-- Перенос — каждый терминал пускает ровно тех же (ADR-0026, п. 8);
-- device_templates и device_personas не трогаются: перезаливки нет.

-- Явная транзакция: Prisma выполняет скрипт без неё, построчно. Без BEGIN временная
-- таблица ON COMMIT DROP исчезла бы сразу, а падение на шаге 3 оставило бы созданные
-- зоны и размещённые двери — повтор миграции после правки данных не прошёл бы.
BEGIN;

-- 1. Новые таблицы, индексы и FK — как сгенерировала Prisma.

-- CreateTable
CREATE TABLE "access_group_zones" (
    "access_group_id" UUID NOT NULL,
    "territory_id" INTEGER NOT NULL,
    "schedule_id" UUID NOT NULL,
    "all_doors" BOOLEAN NOT NULL,

    CONSTRAINT "access_group_zones_pkey" PRIMARY KEY ("access_group_id","territory_id")
);

-- CreateTable
CREATE TABLE "access_group_zone_doors" (
    "access_group_id" UUID NOT NULL,
    "territory_id" INTEGER NOT NULL,
    "device_id" UUID NOT NULL,

    CONSTRAINT "access_group_zone_doors_pkey" PRIMARY KEY ("access_group_id","territory_id","device_id")
);

-- CreateIndex
CREATE INDEX "access_group_zones_territory_id_idx" ON "access_group_zones"("territory_id");

-- CreateIndex
CREATE INDEX "access_group_zones_schedule_id_idx" ON "access_group_zones"("schedule_id");

-- CreateIndex
CREATE INDEX "access_group_zone_doors_device_id_idx" ON "access_group_zone_doors"("device_id");

-- AddForeignKey
ALTER TABLE "access_group_zones" ADD CONSTRAINT "access_group_zones_access_group_id_fkey" FOREIGN KEY ("access_group_id") REFERENCES "access_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_zones" ADD CONSTRAINT "access_group_zones_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_zones" ADD CONSTRAINT "access_group_zones_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_zone_doors" ADD CONSTRAINT "access_group_zone_doors_access_group_id_territory_id_fkey" FOREIGN KEY ("access_group_id", "territory_id") REFERENCES "access_group_zones"("access_group_id", "territory_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_zone_doors" ADD CONSTRAINT "access_group_zone_doors_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. Неразмещённым устройствам из групп — своя зона с именем устройства (ADR-0026, п. 8).
--    Направления — NULL («не учитывать»): данные не выдумываем, установщик заполнит.
CREATE TEMP TABLE auto_zone_devices ON COMMIT DROP AS
SELECT d.id AS device_id,
       CASE WHEN EXISTS (SELECT 1 FROM territories t WHERE t.name = d.name AND t.deleted_at IS NULL)
            THEN d.name || ' (дверь)' ELSE d.name END AS zone_name
FROM devices d
WHERE d.territory_id IS NULL
  AND EXISTS (SELECT 1 FROM access_group_items i WHERE i.device_id = d.id);

WITH created AS (
  INSERT INTO territories (name, updated_at)
  SELECT zone_name, now() FROM auto_zone_devices
  RETURNING id, name
)
UPDATE devices d SET territory_id = c.id
FROM auto_zone_devices a JOIN created c ON c.name = a.zone_name
WHERE d.id = a.device_id;

-- 3. Строки групп. DISTINCT: две двери одной зоны с одним расписанием — одна строка.
--    Две двери одной зоны в одной группе с РАЗНЫМИ расписаниями — нарушение PK:
--    миграция падает (запрос для поиска — docs/DEV_GUIDE.md, «Известные ловушки»).
INSERT INTO access_group_zones (access_group_id, territory_id, schedule_id, all_doors)
SELECT DISTINCT i.access_group_id, d.territory_id, i.schedule_id, (a.device_id IS NOT NULL)
FROM access_group_items i
JOIN devices d ON d.id = i.device_id
LEFT JOIN auto_zone_devices a ON a.device_id = i.device_id;

-- 4. Размещённые заранее двери — «выбранные двери»: в зоне могут быть двери, которых в группе не было.
INSERT INTO access_group_zone_doors (access_group_id, territory_id, device_id)
SELECT i.access_group_id, d.territory_id, i.device_id
FROM access_group_items i
JOIN devices d ON d.id = i.device_id
WHERE NOT EXISTS (SELECT 1 FROM auto_zone_devices a WHERE a.device_id = i.device_id);

-- 5. Только теперь.

-- DropForeignKey
ALTER TABLE "access_group_items" DROP CONSTRAINT "access_group_items_access_group_id_fkey";

-- DropForeignKey
ALTER TABLE "access_group_items" DROP CONSTRAINT "access_group_items_device_id_fkey";

-- DropForeignKey
ALTER TABLE "access_group_items" DROP CONSTRAINT "access_group_items_schedule_id_fkey";

-- DropTable
DROP TABLE "access_group_items";

COMMIT;
