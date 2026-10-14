-- CreateTable
CREATE TABLE "department_work_schedules" (
    "department_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "work_schedule_id" UUID NOT NULL,

    CONSTRAINT "department_work_schedules_pkey" PRIMARY KEY ("department_id","valid_from")
);

-- CreateTable
CREATE TABLE "persona_work_schedules" (
    "persona_id" UUID NOT NULL,
    "valid_from" DATE NOT NULL,
    "work_schedule_id" UUID,

    CONSTRAINT "persona_work_schedules_pkey" PRIMARY KEY ("persona_id","valid_from")
);

-- CreateIndex
CREATE INDEX "department_work_schedules_work_schedule_id_idx" ON "department_work_schedules"("work_schedule_id");

-- CreateIndex
CREATE INDEX "persona_work_schedules_work_schedule_id_idx" ON "persona_work_schedules"("work_schedule_id");

-- AddForeignKey
ALTER TABLE "department_work_schedules" ADD CONSTRAINT "department_work_schedules_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department_work_schedules" ADD CONSTRAINT "department_work_schedules_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "persona_work_schedules" ADD CONSTRAINT "persona_work_schedules_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "persona_work_schedules" ADD CONSTRAINT "persona_work_schedules_work_schedule_id_fkey" FOREIGN KEY ("work_schedule_id") REFERENCES "work_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Шаг 150 (ADR-0031, п. 4): одна строка на дату — первичный ключ. «valid_from не раньше
-- первого числа текущего месяца» — не CHECK: «сегодня» меняется, а CHECK с CURRENT_DATE
-- отверг бы и старые строки при любой перепроверке. Проверяет сервис (localDateString).
