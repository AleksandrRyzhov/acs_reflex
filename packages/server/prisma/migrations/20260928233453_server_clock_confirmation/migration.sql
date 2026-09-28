-- CreateTable
CREATE TABLE "server_clock_confirmations" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "boot_id" TEXT NOT NULL,
    "confirmed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "server_clock_confirmations_pkey" PRIMARY KEY ("id")
);

-- Одна строка, как у licenses: значимо только подтверждение текущей загрузки ОС.
ALTER TABLE "server_clock_confirmations" ADD CONSTRAINT "server_clock_confirmations_single_row" CHECK (id = 1);
