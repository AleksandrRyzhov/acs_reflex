-- CreateTable
CREATE TABLE "territories" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "territories_pkey" PRIMARY KEY ("id")
);

-- Имя уникально среди нескрытых: скрытую «Склад» можно завести заново.
CREATE UNIQUE INDEX "territories_name_active_key" ON "territories" ("name") WHERE "deleted_at" IS NULL;
