-- CreateTable
CREATE TABLE "holidays" (
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "replaces_weekday" SMALLINT,
    "name" TEXT NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "absences" (
    "id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "date_from" DATE NOT NULL,
    "date_to" DATE NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "absences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "absences_persona_id_date_from_idx" ON "absences"("persona_id", "date_from");

-- AddForeignKey
ALTER TABLE "absences" ADD CONSTRAINT "absences_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 149 (ADR-0031, п. 3, 5): ограничения, которых Prisma не выражает.
-- Виды дня календаря — HOLIDAY_KINDS (shared/src/work-time/holidays.ts).
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_kind_check"
  CHECK ("kind" IN ('holiday', 'workday', 'short'));
-- Рабочий перенос ⇔ день недели, по графику которого работают.
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_replaces_weekday_check"
  CHECK (("kind" = 'workday') = ("replaces_weekday" IS NOT NULL)
    AND ("replaces_weekday" IS NULL OR "replaces_weekday" BETWEEN 1 AND 7));
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_name_check"
  CHECK (char_length("name") BETWEEN 1 AND 100);

-- Виды отсутствий — ABSENCE_KINDS (shared/src/work-time/absences.ts).
ALTER TABLE "absences" ADD CONSTRAINT "absences_kind_check"
  CHECK ("kind" IN ('vacation', 'sick', 'businessTrip', 'dayOff', 'other'));
ALTER TABLE "absences" ADD CONSTRAINT "absences_dates_check"
  CHECK ("date_from" <= "date_to");
ALTER TABLE "absences" ADD CONSTRAINT "absences_note_check"
  CHECK ("note" IS NULL OR char_length("note") <= 500);
-- Пересечение отсутствий одного сотрудника — не здесь: EXCLUDE требует btree_gist
-- (ADR-0031, п. 5); сервис проверяет под блокировкой строки сотрудника.
