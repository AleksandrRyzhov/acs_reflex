-- CreateTable
CREATE TABLE "work_schedules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "cycle_length" SMALLINT,
    "cycle_anchor" DATE,
    "late_tolerance_minutes" SMALLINT NOT NULL,
    "early_tolerance_minutes" SMALLINT NOT NULL,
    "calculation" TEXT NOT NULL,
    "respect_holidays" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_schedule_days" (
    "work_schedule_id" UUID NOT NULL,
    "day_index" SMALLINT NOT NULL,
    "is_working" BOOLEAN NOT NULL,
    "start_minute" SMALLINT,
    "duration_minutes" SMALLINT,
    "break_minutes" SMALLINT NOT NULL,

    CONSTRAINT "work_schedule_days_pkey" PRIMARY KEY ("work_schedule_id","day_index")
);

-- CreateIndex
CREATE UNIQUE INDEX "work_schedules_name_key" ON "work_schedules"("name");

-- AddForeignKey
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 148 (ADR-0031, п. 1–2): ограничения, которых Prisma не выражает.
-- Виды и способы подсчёта — WORK_SCHEDULE_KINDS и WORK_CALCULATIONS (shared/src/work-time/schedule.ts).
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_kind_check"
  CHECK ("kind" IN ('weekly', 'cycle', 'flexible'));
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_calculation_check"
  CHECK ("calculation" IN ('firstLast', 'intervals'));
-- Цикл ⇔ длина и опорная дата; у остальных видов их нет.
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_cycle_check"
  CHECK (("kind" = 'cycle') = ("cycle_length" IS NOT NULL AND "cycle_anchor" IS NOT NULL)
    AND ("kind" = 'cycle' OR ("cycle_length" IS NULL AND "cycle_anchor" IS NULL)));
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_cycle_length_check"
  CHECK ("cycle_length" IS NULL OR "cycle_length" BETWEEN 2 AND 28);
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_tolerances_check"
  CHECK ("late_tolerance_minutes" BETWEEN 0 AND 120 AND "early_tolerance_minutes" BETWEEN 0 AND 120);

-- День: 1..7 у недели, 1..28 у цикла (точнее — Zod: вид графика в этой таблице не виден).
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_day_index_check"
  CHECK ("day_index" BETWEEN 1 AND 28);
-- Рабочий ⇔ длительность. Начало — не обязательно: у свободного графика есть только норма.
-- Выходной — без начала и с нулевым перерывом.
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_working_check"
  CHECK ("is_working" = ("duration_minutes" IS NOT NULL)
    AND ("is_working" OR ("start_minute" IS NULL AND "break_minutes" = 0)));
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_start_check"
  CHECK ("start_minute" IS NULL OR "start_minute" BETWEEN 0 AND 1439);
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_duration_check"
  CHECK ("duration_minutes" IS NULL OR "duration_minutes" BETWEEN 1 AND 1440);
-- Перерыв меньше длительности: смена из одного перерыва — не смена.
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_break_check"
  CHECK ("break_minutes" >= 0 AND ("duration_minutes" IS NULL OR "break_minutes" < "duration_minutes"));
