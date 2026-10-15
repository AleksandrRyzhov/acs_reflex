-- AlterTable
ALTER TABLE "persona_changes" ADD COLUMN     "gender_after" TEXT,
ADD COLUMN     "gender_before" TEXT;

-- AlterTable
ALTER TABLE "personas" ADD COLUMN     "gender" TEXT NOT NULL DEFAULT 'male';

-- Пол сотрудника — закрытый список (шаг 164): по нему согласуются тексты рассылок.
-- У всех уже заведённых сотрудников — 'male' (решение заказчика: поле обязательное, по умолчанию «мужской»).
ALTER TABLE "personas" ADD CONSTRAINT "personas_gender" CHECK ("gender" IN ('male', 'female'));
