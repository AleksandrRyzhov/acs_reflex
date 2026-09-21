-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "login" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "is_superadmin" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_permissions" (
    "user_id" UUID NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "user_permissions_pkey" PRIMARY KEY ("user_id","permission")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "path" TEXT NOT NULL DEFAULT '',
    "depth" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_intervals" (
    "id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,

    CONSTRAINT "schedule_intervals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_groups" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_group_items" (
    "id" UUID NOT NULL,
    "access_group_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,

    CONSTRAINT "access_group_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_login_key" ON "users"("login");

-- CreateIndex
CREATE INDEX "user_permissions_user_id_idx" ON "user_permissions"("user_id");

-- CreateIndex
CREATE INDEX "departments_parent_id_idx" ON "departments"("parent_id");

-- CreateIndex
CREATE INDEX "departments_path_idx" ON "departments"("path");

-- CreateIndex
CREATE UNIQUE INDEX "schedules_name_key" ON "schedules"("name");

-- CreateIndex
CREATE INDEX "schedule_intervals_schedule_id_weekday_idx" ON "schedule_intervals"("schedule_id", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "devices_name_key" ON "devices"("name");

-- CreateIndex
CREATE UNIQUE INDEX "access_groups_name_key" ON "access_groups"("name");

-- CreateIndex
CREATE INDEX "access_group_items_schedule_id_idx" ON "access_group_items"("schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_group_items_access_group_id_device_id_key" ON "access_group_items"("access_group_id", "device_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_permissions" ADD CONSTRAINT "user_permissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_intervals" ADD CONSTRAINT "schedule_intervals_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_items" ADD CONSTRAINT "access_group_items_access_group_id_fkey" FOREIGN KEY ("access_group_id") REFERENCES "access_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_items" ADD CONSTRAINT "access_group_items_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_group_items" ADD CONSTRAINT "access_group_items_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================
-- Ограничения, не выразимые в схеме Prisma.
-- Инварианты обеспечиваются базой, а не только кодом: ошибка
-- в приложении не должна приводить к порче данных.
-- ============================================================

-- Главный администратор ровно один.
-- Частичный индекс: ограничение действует только для строк
-- с is_superadmin = true, обычных операторов может быть сколько угодно.
CREATE UNIQUE INDEX "users_single_superadmin"
  ON "users" ((1)) WHERE "is_superadmin" = true;

-- Имена подразделений уникальны среди узлов одного родителя.
-- Два индекса вместо одного: в SQL NULL <> NULL, поэтому для
-- корневых узлов (parent_id IS NULL) обычный UNIQUE не сработал бы.
CREATE UNIQUE INDEX "departments_unique_name_in_parent"
  ON "departments" ("parent_id", "name") WHERE "parent_id" IS NOT NULL;

CREATE UNIQUE INDEX "departments_unique_root_name"
  ON "departments" ("name") WHERE "parent_id" IS NULL;

-- Подразделение не может быть собственным родителем.
-- Более длинные циклы (A → B → A) проверяются в сервисе
-- при перемещении: одним CHECK их не выразить.
ALTER TABLE "departments"
  ADD CONSTRAINT "departments_no_self_parent" CHECK ("parent_id" <> "id");

-- Корректность интервалов расписания.
ALTER TABLE "schedule_intervals"
  ADD CONSTRAINT "schedule_intervals_weekday_range" CHECK ("weekday" BETWEEN 1 AND 7);

ALTER TABLE "schedule_intervals"
  ADD CONSTRAINT "schedule_intervals_minute_range"
  CHECK ("start_minute" BETWEEN 0 AND 1440 AND "end_minute" BETWEEN 0 AND 1440);

ALTER TABLE "schedule_intervals"
  ADD CONSTRAINT "schedule_intervals_order" CHECK ("start_minute" < "end_minute");
