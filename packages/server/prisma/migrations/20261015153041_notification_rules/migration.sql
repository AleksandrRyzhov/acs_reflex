-- CreateTable
CREATE TABLE "notification_rules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "active_schedule_id" UUID,
    "attach_photo" BOOLEAN NOT NULL DEFAULT false,
    "offline_minutes" SMALLINT NOT NULL DEFAULT 5,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_rule_triggers" (
    "rule_id" UUID NOT NULL,
    "trigger" TEXT NOT NULL,

    CONSTRAINT "notification_rule_triggers_pkey" PRIMARY KEY ("rule_id","trigger")
);

-- CreateTable
CREATE TABLE "notification_rule_departments" (
    "rule_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,

    CONSTRAINT "notification_rule_departments_pkey" PRIMARY KEY ("rule_id","department_id")
);

-- CreateTable
CREATE TABLE "notification_rule_personas" (
    "rule_id" UUID NOT NULL,
    "persona_id" UUID NOT NULL,

    CONSTRAINT "notification_rule_personas_pkey" PRIMARY KEY ("rule_id","persona_id")
);

-- CreateTable
CREATE TABLE "notification_rule_devices" (
    "rule_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,

    CONSTRAINT "notification_rule_devices_pkey" PRIMARY KEY ("rule_id","device_id")
);

-- CreateTable
CREATE TABLE "notification_rule_territories" (
    "rule_id" UUID NOT NULL,
    "territory_id" INTEGER NOT NULL,

    CONSTRAINT "notification_rule_territories_pkey" PRIMARY KEY ("rule_id","territory_id")
);

-- CreateTable
CREATE TABLE "notification_rule_recipients" (
    "rule_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,

    CONSTRAINT "notification_rule_recipients_pkey" PRIMARY KEY ("rule_id","recipient_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_rules_name_key" ON "notification_rules"("name");

-- CreateIndex
CREATE INDEX "notification_rules_active_schedule_id_idx" ON "notification_rules"("active_schedule_id");

-- CreateIndex
CREATE INDEX "notification_rule_departments_department_id_idx" ON "notification_rule_departments"("department_id");

-- CreateIndex
CREATE INDEX "notification_rule_personas_persona_id_idx" ON "notification_rule_personas"("persona_id");

-- CreateIndex
CREATE INDEX "notification_rule_devices_device_id_idx" ON "notification_rule_devices"("device_id");

-- CreateIndex
CREATE INDEX "notification_rule_territories_territory_id_idx" ON "notification_rule_territories"("territory_id");

-- CreateIndex
CREATE INDEX "notification_rule_recipients_recipient_id_idx" ON "notification_rule_recipients"("recipient_id");

-- AddForeignKey
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_active_schedule_id_fkey" FOREIGN KEY ("active_schedule_id") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_triggers" ADD CONSTRAINT "notification_rule_triggers_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_departments" ADD CONSTRAINT "notification_rule_departments_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_departments" ADD CONSTRAINT "notification_rule_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_personas" ADD CONSTRAINT "notification_rule_personas_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_personas" ADD CONSTRAINT "notification_rule_personas_persona_id_fkey" FOREIGN KEY ("persona_id") REFERENCES "personas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_devices" ADD CONSTRAINT "notification_rule_devices_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_devices" ADD CONSTRAINT "notification_rule_devices_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_territories" ADD CONSTRAINT "notification_rule_territories_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_territories" ADD CONSTRAINT "notification_rule_territories_territory_id_fkey" FOREIGN KEY ("territory_id") REFERENCES "territories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_recipients" ADD CONSTRAINT "notification_rule_recipients_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_recipients" ADD CONSTRAINT "notification_rule_recipients_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "notification_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Шаг 163 (ADR-0032, п. 5): ограничения, которых Prisma не выражает.
-- Каталог триггеров закрыт: новый ключ NOTIFICATION_TRIGGERS — новая миграция с этим списком.
ALTER TABLE "notification_rule_triggers" ADD CONSTRAINT "notification_rule_triggers_trigger" CHECK (
  "trigger" IN (
    'arrival', 'departure', 'passage', 'denied', 'unknownPerson', 'doorAlarm', 'deviceTamper',
    'deviceOffline', 'emergency', 'loginFailures', 'serverHealth'
  )
);
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_offline_minutes" CHECK (
  "offline_minutes" BETWEEN 1 AND 1440
);
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_name_not_blank" CHECK (length(btrim("name")) > 0);
