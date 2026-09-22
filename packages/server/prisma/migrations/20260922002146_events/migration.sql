-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT NOT NULL,
    "actor_user_id" UUID,
    "actor_name_snapshot" TEXT,
    "actor_login_snapshot" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "persona_id" UUID,
    "persona_name_snapshot" TEXT,
    "device_id" UUID,
    "device_name_snapshot" TEXT,
    "user_id" UUID,
    "user_login_snapshot" TEXT,
    "department_id" UUID,
    "department_name_snapshot" TEXT,
    "access_group_id" UUID,
    "access_group_name_snapshot" TEXT,
    "schedule_id" UUID,
    "schedule_name_snapshot" TEXT,
    "summary" TEXT NOT NULL,
    "affected_count" INTEGER,
    "entity_id" TEXT,
    "entity_type" TEXT,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id","occurred_at")
);

-- CreateTable
CREATE TABLE "event_outbox" (
    "id" BIGSERIAL NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_occurred_at" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "events_occurred_at_idx" ON "events"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "events_type_idx" ON "events"("type");

-- CreateIndex
CREATE INDEX "events_persona_id_idx" ON "events"("persona_id");

-- CreateIndex
CREATE INDEX "events_actor_user_id_idx" ON "events"("actor_user_id");

-- CreateIndex
CREATE INDEX "event_outbox_event_id_event_occurred_at_idx" ON "event_outbox"("event_id", "event_occurred_at");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_access_group_id_fkey" FOREIGN KEY ("access_group_id") REFERENCES "access_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_event_id_event_occurred_at_fkey" FOREIGN KEY ("event_id", "event_occurred_at") REFERENCES "events"("id", "occurred_at") ON DELETE CASCADE ON UPDATE CASCADE;
