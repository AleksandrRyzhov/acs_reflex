-- Номер сотрудника в терминале (шаг 91): employeeNo = terminal_no.
--
-- То же, что сгенерировал бы Prisma (`ADD COLUMN "terminal_no" SERIAL NOT NULL`),
-- но в два приёма: SERIAL раздал бы номера существующим строкам в физическом
-- порядке таблицы. Здесь — по дате заведения (id — для равных дат): у давних
-- сотрудников меньшие номера, и повторный прогон на копии базы даёт те же номера.
-- Номера получают все строки, включая мягко удалённых (stage2-devices.md,
-- «personas.terminal_no»).

CREATE SEQUENCE "personas_terminal_no_seq" AS INTEGER;

ALTER TABLE "personas" ADD COLUMN "terminal_no" INTEGER;

UPDATE "personas" p
SET "terminal_no" = numbered.no
FROM (
  SELECT "id", nextval('"personas_terminal_no_seq"') AS no
  FROM (SELECT "id" FROM "personas" ORDER BY "created_at", "id") ordered
) numbered
WHERE p."id" = numbered."id";

ALTER TABLE "personas"
  ALTER COLUMN "terminal_no" SET DEFAULT nextval('"personas_terminal_no_seq"'),
  ALTER COLUMN "terminal_no" SET NOT NULL;

-- Как у SERIAL: последовательность удаляется вместе с колонкой.
ALTER SEQUENCE "personas_terminal_no_seq" OWNED BY "personas"."terminal_no";

-- CreateIndex
CREATE UNIQUE INDEX "personas_terminal_no_key" ON "personas"("terminal_no");
