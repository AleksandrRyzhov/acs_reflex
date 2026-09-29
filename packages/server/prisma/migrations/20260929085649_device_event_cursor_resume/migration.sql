-- Шаг 100: начало новой эпохи после замены терминала — номер, с которого
-- читать, найдёт поиск по времени с этого момента. NULL — действует last_serial_no.
-- AlterTable
ALTER TABLE "device_event_cursors" ADD COLUMN     "resume_from" TIMESTAMP(3);
