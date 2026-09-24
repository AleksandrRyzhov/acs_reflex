-- CreateTable
CREATE TABLE "personas" (
    "id" UUID NOT NULL,
    "last_name" TEXT NOT NULL,
    "first_name" TEXT NOT NULL,
    "middle_name" TEXT,
    "search_name" TEXT NOT NULL,
    "personnel_number" TEXT,
    "department_id" UUID NOT NULL,
    "access_group_id" UUID NOT NULL,
    "position_id" UUID,
    "phone" TEXT,
    "note" TEXT,
    "valid_from" DATE,
    "valid_until" DATE,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "personas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "personas_department_id_idx" ON "personas"("department_id");

-- CreateIndex
CREATE INDEX "personas_access_group_id_idx" ON "personas"("access_group_id");

-- CreateIndex
CREATE INDEX "personas_position_id_idx" ON "personas"("position_id");

-- CreateIndex
CREATE INDEX "personas_search_name_idx" ON "personas"("search_name");

-- AddForeignKey
ALTER TABLE "personas" ADD CONSTRAINT "personas_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "personas" ADD CONSTRAINT "personas_access_group_id_fkey" FOREIGN KEY ("access_group_id") REFERENCES "access_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "personas" ADD CONSTRAINT "personas_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Табельный номер уникален только среди неудалённых сотрудников:
-- номер уволенного можно выдать новому.
CREATE UNIQUE INDEX "personas_personnel_number_active_key"
  ON "personas" ("personnel_number")
  WHERE "deleted_at" IS NULL AND "personnel_number" IS NOT NULL;

-- Срок доступа: начало не позже конца. Границы 2000-2037 держит схема Zod,
-- а не БД: это ограничение терминалов, а не целостности данных.
ALTER TABLE "personas" ADD CONSTRAINT "personas_valid_range"
  CHECK ("valid_from" IS NULL OR "valid_until" IS NULL OR "valid_from" <= "valid_until");
