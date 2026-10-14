-- CreateTable
CREATE TABLE "report_presets" (
    "id" UUID NOT NULL,
    "owner_user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "report_type" TEXT NOT NULL,
    "period_kind" TEXT NOT NULL,
    "date_from" DATE,
    "date_to" DATE,
    "include_nested" BOOLEAN NOT NULL DEFAULT true,
    "group_by" TEXT,
    "threshold_minutes" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_presets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_preset_departments" (
    "preset_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,

    CONSTRAINT "report_preset_departments_pkey" PRIMARY KEY ("preset_id","department_id")
);

-- CreateTable
CREATE TABLE "report_preset_personas" (
    "preset_id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,

    CONSTRAINT "report_preset_personas_pkey" PRIMARY KEY ("preset_id","persona_id")
);

-- CreateTable
CREATE TABLE "report_preset_territories" (
    "preset_id" UUID NOT NULL,
    "territory_id" INTEGER NOT NULL,

    CONSTRAINT "report_preset_territories_pkey" PRIMARY KEY ("preset_id","territory_id")
);

-- CreateTable
CREATE TABLE "report_preset_devices" (
    "preset_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,

    CONSTRAINT "report_preset_devices_pkey" PRIMARY KEY ("preset_id","device_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "report_presets_owner_user_id_name_key" ON "report_presets"("owner_user_id", "name");

-- CreateIndex
CREATE INDEX "report_preset_departments_department_id_idx" ON "report_preset_departments"("department_id");

-- CreateIndex
CREATE INDEX "report_preset_personas_persona_id_idx" ON "report_preset_personas"("persona_id");

-- CreateIndex
CREATE INDEX "report_preset_territories_territory_id_idx" ON "report_preset_territories"("territory_id");

-- CreateIndex
CREATE INDEX "report_preset_devices_device_id_idx" ON "report_preset_devices"("device_id");

-- AddForeignKey
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_departments" ADD CONSTRAINT "report_preset_departments_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "report_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_departments" ADD CONSTRAINT "report_preset_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_personas" ADD CONSTRAINT "report_preset_personas_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "report_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_personas" ADD CONSTRAINT "report_preset_personas_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_territories" ADD CONSTRAINT "report_preset_territories_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "report_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_territories" ADD CONSTRAINT "report_preset_territories_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_devices" ADD CONSTRAINT "report_preset_devices_preset_id_fkey" FOREIGN KEY ("preset_id") REFERENCES "report_presets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_preset_devices" ADD CONSTRAINT "report_preset_devices_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 147 (ADR-0029, п. 8): ограничения, которых Prisma не выражает.
-- report_type без CHECK: каталог отчётов пополняется без миграций (проверяет Zod).
-- Период — из REPORT_PERIOD_KINDS (shared/src/reports/params.ts).
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_period_kind_check"
  CHECK ("period_kind" IN ('today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'custom'));
-- Свой период ⇔ обе даты; у остальных дат нет.
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_custom_dates_check"
  CHECK (("period_kind" = 'custom') = ("date_from" IS NOT NULL AND "date_to" IS NOT NULL)
    AND ("period_kind" = 'custom' OR ("date_from" IS NULL AND "date_to" IS NULL)));
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_dates_order_check"
  CHECK ("date_from" IS NULL OR "date_to" IS NULL OR "date_from" <= "date_to");
-- Группировка — из REPORT_GROUP_BY_KINDS (shared/src/reports/presets.ts).
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_group_by_check"
  CHECK ("group_by" IS NULL OR "group_by" IN ('department', 'territory', 'device', 'day'));
-- Порог — до недели в минутах.
ALTER TABLE "report_presets" ADD CONSTRAINT "report_presets_threshold_minutes_check"
  CHECK ("threshold_minutes" IS NULL OR "threshold_minutes" BETWEEN 0 AND 10080);
