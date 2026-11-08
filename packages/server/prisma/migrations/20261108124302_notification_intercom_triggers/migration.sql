-- CreateTable
CREATE TABLE "notification_rule_intercom_numbers" (
    "rule_id" UUID NOT NULL,
    "number_id" UUID NOT NULL,

    CONSTRAINT "notification_rule_intercom_numbers_pkey" PRIMARY KEY ("rule_id","number_id")
);

-- CreateIndex
CREATE INDEX "notification_rule_intercom_numbers_number_id_idx" ON "notification_rule_intercom_numbers"("number_id");

-- AddForeignKey
ALTER TABLE "notification_rule_intercom_numbers" ADD CONSTRAINT "notification_rule_intercom_numbers_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_intercom_numbers" ADD CONSTRAINT "notification_rule_intercom_numbers_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "intercom_numbers"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Шаг 180: каталог триггеров закрыт (ADR-0032, п. 5) — новый список вместо старого.
ALTER TABLE "notification_rule_triggers" DROP CONSTRAINT "notification_rule_triggers_trigger";
ALTER TABLE "notification_rule_triggers" ADD CONSTRAINT "notification_rule_triggers_trigger" CHECK (
  "trigger" IN (
    'arrival', 'departure', 'passage', 'denied', 'unknownPerson', 'doorAlarm', 'deviceTamper',
    'deviceOffline', 'emergency', 'loginFailures', 'serverHealth',
    'intercomCall', 'intercomMissed'
  )
);