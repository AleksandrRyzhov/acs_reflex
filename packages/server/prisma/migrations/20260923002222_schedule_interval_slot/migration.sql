-- Лимит 8 интервалов на день (шаг 52, ограничение weekPlan терминалов
-- Hikvision) держит колонка `slot` + CHECK + уникальный индекс, а не
-- проверка COUNT в коде — иначе гонки.
--
-- Сгенерированный Prisma `ADD COLUMN "slot" INTEGER NOT NULL` падает на
-- непустой таблице (сидирование уже создало интервалы расписания «24/7»),
-- поэтому колонка добавляется nullable, заполняется, и только потом
-- переводится в NOT NULL + CHECK.

-- DropIndex
DROP INDEX "schedule_intervals_schedule_id_weekday_idx";

-- AlterTable
ALTER TABLE "schedule_intervals" ADD COLUMN "slot" INTEGER;

-- Существующим интервалам — номера 1..n внутри (расписание, день) по времени начала.
UPDATE "schedule_intervals" AS si SET "slot" = numbered.rn
FROM (
  SELECT id, row_number() OVER (PARTITION BY schedule_id, weekday ORDER BY start_minute, id) AS rn
  FROM "schedule_intervals"
) AS numbered
WHERE si.id = numbered.id;

ALTER TABLE "schedule_intervals" ALTER COLUMN "slot" SET NOT NULL;
ALTER TABLE "schedule_intervals"
  ADD CONSTRAINT "schedule_intervals_slot_range" CHECK ("slot" BETWEEN 1 AND 8);

-- CreateIndex
CREATE UNIQUE INDEX "schedule_intervals_schedule_id_weekday_slot_key" ON "schedule_intervals"("schedule_id", "weekday", "slot");
