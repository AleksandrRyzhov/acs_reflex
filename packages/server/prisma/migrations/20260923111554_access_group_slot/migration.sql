-- Лимит 128 групп доступа (шаг 55, ограничение устройств Hikvision) держит
-- колонка `slot` + CHECK + уникальный индекс, а не проверка COUNT в коде —
-- иначе гонки.
--
-- Сгенерированный Prisma `ADD COLUMN "slot" INTEGER NOT NULL` падает на
-- непустой таблице (сидирование уже создало группу «Всегда»), поэтому
-- колонка добавляется nullable, заполняется, и только потом переводится
-- в NOT NULL + CHECK.

-- AlterTable
ALTER TABLE "access_groups" ADD COLUMN "slot" INTEGER;

-- Существующим группам — номера 1..n по порядку создания.
UPDATE "access_groups" AS g SET "slot" = n.rn
FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM "access_groups") AS n
WHERE g.id = n.id;

ALTER TABLE "access_groups" ALTER COLUMN "slot" SET NOT NULL;
ALTER TABLE "access_groups"
  ADD CONSTRAINT "access_groups_slot_range" CHECK ("slot" BETWEEN 1 AND 128);

-- CreateIndex
CREATE UNIQUE INDEX "access_groups_slot_key" ON "access_groups"("slot");
