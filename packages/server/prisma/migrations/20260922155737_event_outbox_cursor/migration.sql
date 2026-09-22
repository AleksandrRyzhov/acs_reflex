-- CreateTable
CREATE TABLE "event_outbox_cursor" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "last_purged_id" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "event_outbox_cursor_pkey" PRIMARY KEY ("id")
);

-- Ограничение на уровне БД, как у licenses_single_row: строка всегда
-- ровно одна, иначе стало бы неясно, какая граница действует.
ALTER TABLE "event_outbox_cursor" ADD CONSTRAINT "event_outbox_cursor_single_row" CHECK (id = 1);

-- Начальная строка: коду не нужно create-or-update при первой очистке,
-- он всегда просто UPDATE ... WHERE id = 1.
INSERT INTO "event_outbox_cursor" ("id", "last_purged_id") VALUES (1, 0);
