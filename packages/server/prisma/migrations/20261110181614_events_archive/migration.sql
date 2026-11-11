-- Шаг 234 (ADR-0047, п. 7): архив журнала событий — вторая партиционированная
-- таблица той же структуры, что events. Написано руками: Prisma не умеет
-- PARTITION BY и предложила бы обычную таблицу (ADR-0008).
--
-- Месяц переносится сюда целиком (шаг 235): ALTER TABLE events DETACH PARTITION
-- "events_ГГГГ_ММ", затем ATTACH к events_archive — без копирования строк. Отсюда
-- требования к структуре, проверяемые events-archive-structure.integration.spec.ts:
--   - колонки — те же имена, типы и NOT NULL (порядок — как у events);
--   - CHECK — те же тела и ТЕ ЖЕ ИМЕНА (events_kind, events_movement): ATTACH
--     сопоставляет CHECK партиции с родителем по имени и отказывает
--     «child table is missing constraint», если имя другое;
--   - индексы — те же определения (имена свои: имя индекса уникально в схеме):
--     ATTACH подхватывает готовые индексы партиции, а не строит новые на SD.
--
-- id без DEFAULT: строки приходят из events с готовым id, а у позднего события
-- id берётся из последовательности events_id_seq (ADR-0047, п. 13) — одна
-- нумерация на журнал с архивом.
--
-- Партиций миграция не создаёт: архив пуст, месяцы приходят переносом (шаг 235)
-- или создаются по требованию для поздних событий (EventsPartitionService).
-- CHECK границ месяца у существующих партиций events миграция не добавляет
-- (ADR-0047, п. 9): проверка всех месяцев на Pi заняла бы минуты.

CREATE TABLE "events_archive" (
    "device_id" UUID,
    "serial_no" BIGINT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_name_snapshot" TEXT,
    "major" SMALLINT,
    "minor" SMALLINT,
    "persona_id" UUID,
    "department_id" UUID,
    "employee_no" TEXT,
    "device_user_name" TEXT,
    "card_no" TEXT,
    "verify_mode" TEXT,
    "attendance_status" TEXT,
    "door_no" SMALLINT,
    "reader_no" SMALLINT,
    "received_at" TIMESTAMP(3),
    "device_reported_at" TIMESTAMP(3),
    "type" TEXT,
    "persona_name_snapshot" TEXT,
    "department_name_snapshot" TEXT,
    "actor_user_id" UUID,
    "actor_name_snapshot" TEXT,
    "actor_login_snapshot" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "user_id" UUID,
    "user_login_snapshot" TEXT,
    "access_group_id" UUID,
    "access_group_name_snapshot" TEXT,
    "schedule_id" UUID,
    "schedule_name_snapshot" TEXT,
    "summary" TEXT,
    "affected_count" INTEGER,
    "entity_id" TEXT,
    "entity_type" TEXT,
    "id" BIGINT NOT NULL,
    "from_territory_id" INTEGER,
    "to_territory_id" INTEGER,

    CONSTRAINT "events_archive_pkey" PRIMARY KEY ("occurred_at", "id"),
    -- Тело — как у events_kind (миграция unified_events), имя — то же.
    CONSTRAINT "events_kind" CHECK (
        (
            "type" IS NULL
            AND "device_id" IS NOT NULL
            AND "serial_no" IS NOT NULL
            AND "major" IS NOT NULL
            AND "minor" IS NOT NULL
            AND "received_at" IS NOT NULL
            AND "device_name_snapshot" IS NOT NULL
            AND "summary" IS NULL
        )
        OR (
            "type" IS NOT NULL
            AND "summary" IS NOT NULL
            AND "serial_no" IS NULL
            AND "major" IS NULL
            AND "minor" IS NULL
        )
    ),
    -- Тело — как у events_movement (миграция event_movement), имя — то же.
    CONSTRAINT "events_movement" CHECK (
        ("type" IS NULL OR ("from_territory_id" IS NULL AND "to_territory_id" IS NULL))
        AND (
            ("from_territory_id" IS NULL AND "to_territory_id" IS NULL)
            OR "from_territory_id" IS DISTINCT FROM "to_territory_id"
        )
    )
) PARTITION BY RANGE ("occurred_at");

-- Дедупликация поздних событий терминала: createMany({ skipDuplicates }) по EventArchive.
CREATE UNIQUE INDEX "events_archive_device_id_occurred_at_serial_no_key" ON "events_archive"("device_id", "occurred_at", "serial_no");

-- Частичные индексы — те же определения, что у events (Prisma их не описывает).
CREATE INDEX "events_archive_persona_id_occurred_at_id_idx" ON "events_archive"("persona_id", "occurred_at" DESC, "id" DESC) WHERE "persona_id" IS NOT NULL;
CREATE INDEX "events_archive_type_occurred_at_idx" ON "events_archive"("type", "occurred_at" DESC) WHERE "type" IS NOT NULL;
CREATE INDEX "events_archive_actor_user_id_occurred_at_idx" ON "events_archive"("actor_user_id", "occurred_at" DESC) WHERE "actor_user_id" IS NOT NULL;
