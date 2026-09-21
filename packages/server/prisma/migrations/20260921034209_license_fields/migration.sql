/*
  Warnings:

  - Added the required column `license_id` to the `licenses` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "licenses" ADD COLUMN     "license_id" TEXT NOT NULL,
ADD COLUMN     "organization" TEXT;

-- Лицензия в системе всегда ровно одна.
-- Ограничение на уровне БД, а не только в коде: иначе ошибка или
-- прямой INSERT могли бы создать вторую строку, и стало бы неясно,
-- какая лицензия действует.
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_single_row" CHECK (id = 1);
