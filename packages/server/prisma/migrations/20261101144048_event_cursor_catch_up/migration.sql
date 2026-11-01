-- Граница догона известного терминала (шаг 221, ADR-0044, п. 14): проходы до
-- неё засчитываются сотруднику только при совпавшем ФИО.
ALTER TABLE "device_event_cursors" ADD COLUMN "catch_up_until_serial_no" BIGINT;
