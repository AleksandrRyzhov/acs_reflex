-- Журнал проходов access_events и курсор приёма событий (шаг 98, ADR-0015).
--
-- Каркас сгенерирован `prisma migrate dev --create-only`, дальше правлен руками:
-- Prisma не умеет PARTITION BY (ADR-0008). Следующая миграция по access_events —
-- тоже только --create-only с ручной правкой.

-- CreateTable
CREATE TABLE "device_event_cursors" (
    "device_id" UUID NOT NULL,
    "epoch" INTEGER NOT NULL DEFAULT 1,
    "last_serial_no" BIGINT NOT NULL DEFAULT 0,
    "last_event_at" TIMESTAMP(3),

    CONSTRAINT "device_event_cursors_pkey" PRIMARY KEY ("device_id")
);

ALTER TABLE "device_event_cursors" ADD CONSTRAINT "device_event_cursors_epoch_positive" CHECK ("epoch" >= 1);
ALTER TABLE "device_event_cursors" ADD CONSTRAINT "device_event_cursors_serial_non_negative" CHECK ("last_serial_no" >= 0);

-- Курсор — часть устройства: удалили устройство — курсор не нужен.
ALTER TABLE "device_event_cursors" ADD CONSTRAINT "device_event_cursors_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Партиционированная по месяцам occurred_at. Внешних ключей нет намеренно
-- (ADR-0015): SetNull при удалении устройства переписал бы миллионы строк,
-- а FK на партиционированную таблицу несовместим с DROP партиции (ADR-0008).
-- DEFAULT-партиции нет: при ней новую партицию не создать, пока в DEFAULT
-- лежат строки её месяца, — пришлось бы переносить строки.
CREATE TABLE "access_events" (
    "device_id" UUID NOT NULL,
    "serial_no" BIGINT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "device_name_snapshot" TEXT NOT NULL,
    "major" SMALLINT NOT NULL,
    "minor" SMALLINT NOT NULL,
    "persona_id" UUID,
    "department_id" UUID,
    "employee_no" TEXT,
    "device_user_name" TEXT,
    "card_no" TEXT,
    "verify_mode" TEXT,
    "attendance_status" TEXT,
    "door_no" SMALLINT,
    "reader_no" SMALLINT,
    "direction" SMALLINT,
    "received_at" TIMESTAMP(3) NOT NULL,
    "device_reported_at" TIMESTAMP(3),
    "picture_sha256" TEXT,

    -- Он же дедупликация повторно прочитанной страницы журнала устройства.
    CONSTRAINT "access_events_pkey" PRIMARY KEY ("device_id","serial_no","occurred_at")
) PARTITION BY RANGE ("occurred_at");

-- 1 — вход, 2 — выход (настройка устройства), NULL — не задано.
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_direction" CHECK ("direction" IN (1, 2));
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_picture_sha256_format" CHECK ("picture_sha256" ~ '^[0-9a-f]{64}$');

-- Индексы на родителе — Postgres создаёт их на каждой партиции сам.
CREATE INDEX "access_events_occurred_at_idx" ON "access_events"("occurred_at" DESC);
-- Проходы сотрудника (карточка, отчёты). Частичный: события двери и чужие
-- люди без сотрудника в индекс не попадают — меньше записи на SD.
CREATE INDEX "access_events_persona_id_occurred_at_idx" ON "access_events"("persona_id", "occurred_at" DESC) WHERE "persona_id" IS NOT NULL;

-- Партиции на текущий и следующие два месяца — стартовое состояние; дальше их
-- ведёт EventsPartitionService. Месяц считается по UTC явно: occurred_at хранит
-- UTC, а date_trunc(now()) взял бы месяц в поясе сессии Postgres, который на
-- установке может быть поясом объекта.
DO $$
DECLARE
    month_start date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
    i int;
BEGIN
    FOR i IN 0..2 LOOP
        EXECUTE format(
            'CREATE TABLE IF NOT EXISTS %I PARTITION OF "access_events" FOR VALUES FROM (%L) TO (%L)',
            'access_events_' || to_char(month_start + (i || ' months')::interval, 'YYYY_MM'),
            (month_start + (i || ' months')::interval)::date,
            (month_start + ((i + 1) || ' months')::interval)::date
        );
    END LOOP;
END $$;
