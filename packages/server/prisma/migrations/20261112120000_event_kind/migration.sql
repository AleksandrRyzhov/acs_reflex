-- Шаг 250 (ADR-0049, п. 5–7, 10): вид события терминала хранится в строке
-- журнала. Колонка "kind" — в events и events_archive (одна структура, ADR-0047,
-- п. 7); старые строки переводятся здесь же; CHECK events_kind требует вид у
-- события терминала и запрещает его у записи аудита.
--
-- Написана руками: Prisma сгенерировала бы только ADD COLUMN, а перевод и CHECK
-- на партиционированных таблицах она не описывает (ADR-0008).
--
-- Явная транзакция: Prisma выполняет скрипт без неё (образец — access_by_zones).
-- Без BEGIN временная таблица ON COMMIT DROP исчезла бы сразу, а падение посреди
-- перевода оставило бы журнал наполовину с видом. Перевод — по одной партиции за
-- раз: каждый UPDATE читает и пишет один месяц, а не весь журнал разом. До первых
-- объектов строк мало (ADR-0049, «Контекст»); атомарность важнее длительности.
--
-- Это не нарушение запрета №4 (события неизменяемы): запрет — про код
-- приложения, перевод старых строк миграцией решён ADR-0049, п. 7, 10.
--
-- Таблица перевода ниже — копия ISAPI_EVENT_KINDS (devices/driver/isapi-event-kinds.ts)
-- на момент шага 250, коды десятичными (major 1 = 0x1, minor 1035 = 0x40b).
-- Совпадение сверяет event-kind.integration.spec.ts. Код добавят в таблицу
-- драйвера позже — эту миграцию не правят: строки *.unknown с этим кодом
-- переводит миграция данных того выпуска (ADR-0049, п. 7).

BEGIN;

-- 1. Колонка — последней в обеих таблицах: порядок колонок у events и архива
--    один (events-archive-structure.integration.spec.ts). Без DEFAULT — только
--    запись в каталог, таблица не переписывается.
ALTER TABLE "events" ADD COLUMN "kind" TEXT;
ALTER TABLE "events_archive" ADD COLUMN "kind" TEXT;

-- 2. Перевод кода ISAPI в вид.
CREATE TEMPORARY TABLE "event_kind_translation" (
    "major" SMALLINT NOT NULL,
    "minor" SMALLINT NOT NULL,
    "kind" TEXT NOT NULL,
    PRIMARY KEY ("major", "minor")
) ON COMMIT DROP;

INSERT INTO "event_kind_translation" ("major", "minor", "kind") VALUES
    (1, 1028, 'alarm.caseTampered'),
    (1, 1029, 'alarm.caseTamperRestored'),
    (1, 1030, 'alarm.readerTampered'),
    (1, 1031, 'alarm.readerTamperRestored'),
    (1, 1034, 'alarm.duress'),
    (1, 1035, 'alarm.eventStorageFull'),
    (1, 1036, 'alarm.cardAttemptsExceeded'),
    (1, 1039, 'alarm.doorModuleTampered'),
    (1, 1040, 'alarm.doorModuleTamperRestored'),
    (1, 1089, 'alarm.doorPasswordAttemptsExceeded'),
    (1, 1090, 'alarm.passageStorageFull'),
    (2, 38, 'device.ipConflict'),
    (2, 39, 'device.networkLost'),
    (2, 1024, 'device.powerOn'),
    (2, 1025, 'device.powerOff'),
    (2, 1031, 'device.networkRestored'),
    (2, 1032, 'device.flashError'),
    (2, 1033, 'device.readerOffline'),
    (2, 1034, 'device.readerOnline'),
    (2, 1039, 'device.doorModuleOffline'),
    (2, 1040, 'device.doorModuleOnline'),
    (2, 1064, 'device.menuLocked'),
    (2, 1065, 'device.menuUnlocked'),
    (2, 1066, 'device.antipassbackServerLost'),
    (2, 1067, 'device.antipassbackServerRestored'),
    (2, 1103, 'device.interlockServerLost'),
    (2, 1104, 'device.interlockServerRestored'),
    (3, 80, 'device.menuLogin'),
    (3, 90, 'device.localFirmwareUpgrade'),
    (3, 93, 'device.localConfigExport'),
    (3, 94, 'device.localConfigImport'),
    (3, 112, 'device.remoteLogin'),
    (3, 113, 'device.remoteLogout'),
    (3, 118, 'device.remoteConfigRead'),
    (3, 119, 'device.remoteConfigChange'),
    (3, 121, 'device.eventStreamConnected'),
    (3, 122, 'device.eventStreamDisconnected'),
    (3, 123, 'device.remoteReboot'),
    (3, 126, 'device.remoteFirmwareUpgrade'),
    (3, 134, 'device.remoteConfigExport'),
    (3, 135, 'device.remoteConfigImport'),
    (3, 240, 'device.localActivation'),
    (3, 241, 'device.remoteActivation'),
    (3, 311, 'device.remoteLoginLocked'),
    (3, 312, 'device.remoteLoginUnlocked'),
    (3, 1024, 'remote.doorOpened'),
    (3, 1025, 'remote.doorClosed'),
    (3, 1026, 'remote.doorAlwaysOpen'),
    (3, 1027, 'remote.doorAlwaysClosed'),
    (3, 1028, 'device.timeSetRemotely'),
    (3, 1029, 'device.timeSyncedNtp'),
    (3, 1030, 'device.allCardsDeletedRemotely'),
    (3, 1031, 'device.remoteFactoryReset'),
    (3, 1034, 'device.localFactoryReset'),
    (3, 1035, 'device.remoteSnapshot'),
    (3, 1036, 'device.networkSettingsChanged'),
    (3, 1038, 'device.centerSettingsChanged'),
    (3, 1049, 'device.remoteArmed'),
    (3, 1050, 'device.remoteDisarmed'),
    (3, 1055, 'device.m1EncryptionCheckOn'),
    (3, 1056, 'device.m1EncryptionCheckOff'),
    (3, 1057, 'device.nfcDoorOpenOn'),
    (3, 1058, 'device.nfcDoorOpenOff'),
    (3, 1071, 'device.localUsersImport'),
    (3, 1072, 'device.localUsersExport'),
    (3, 1073, 'device.certificateCreated'),
    (3, 1074, 'device.certificateUploaded'),
    (3, 1075, 'device.certificateDeleted'),
    (3, 1078, 'device.qrKeyChanged'),
    (3, 9729, 'device.remoteAdminPasswordReset'),
    (5, 1, 'passage.card'),
    (5, 2, 'passage.cardPin'),
    (5, 3, 'denied.cardPinWrong'),
    (5, 4, 'denied.cardPinTimeout'),
    (5, 5, 'denied.cardPinTimeout'),
    (5, 6, 'denied.noPermission'),
    (5, 7, 'denied.outsideSchedule'),
    (5, 8, 'denied.expired'),
    (5, 9, 'denied.cardUnknown'),
    (5, 10, 'denied.antipassback'),
    (5, 11, 'denied.interlock'),
    (5, 12, 'denied.cardNotInMultiFactorGroup'),
    (5, 13, 'denied.multiFactorOutsideTime'),
    (5, 14, 'denied.superPasswordWrong'),
    (5, 15, 'passage.multiFactor'),
    (5, 16, 'device.multiFactorStepAccepted'),
    (5, 17, 'door.firstCardModeOn'),
    (5, 18, 'door.firstCardModeOff'),
    (5, 19, 'door.alwaysOpenOn'),
    (5, 20, 'door.alwaysOpenOff'),
    (5, 21, 'door.lockOpened'),
    (5, 22, 'door.lockClosed'),
    (5, 23, 'button.exitPressed'),
    (5, 24, 'button.exitReleased'),
    (5, 25, 'door.opened'),
    (5, 26, 'door.closed'),
    (5, 27, 'door.forcedOpen'),
    (5, 28, 'door.notClosedInTime'),
    (5, 31, 'door.alwaysClosedOn'),
    (5, 32, 'door.alwaysClosedOff'),
    (5, 33, 'remote.doorOpenedMultiFactor'),
    (5, 34, 'passage.superPassword'),
    (5, 35, 'denied.multiFactorRepeated'),
    (5, 36, 'denied.multiFactorTimeout'),
    (5, 38, 'passage.fingerprint'),
    (5, 39, 'denied.fingerprintMismatch'),
    (5, 40, 'passage.cardFingerprint'),
    (5, 41, 'denied.cardFingerprint'),
    (5, 42, 'denied.cardFingerprintTimeout'),
    (5, 43, 'passage.cardFingerprintPin'),
    (5, 44, 'denied.cardFingerprintPin'),
    (5, 45, 'denied.cardFingerprintPinTimeout'),
    (5, 46, 'passage.fingerprintPin'),
    (5, 47, 'denied.fingerprintPin'),
    (5, 48, 'denied.fingerprintPinTimeout'),
    (5, 49, 'denied.fingerprintUnknown'),
    (5, 51, 'intercom.centerCall'),
    (5, 54, 'passage.faceFingerprint'),
    (5, 55, 'denied.faceFingerprint'),
    (5, 56, 'denied.faceFingerprintTimeout'),
    (5, 57, 'passage.facePin'),
    (5, 58, 'denied.facePin'),
    (5, 59, 'denied.facePinTimeout'),
    (5, 60, 'passage.faceCard'),
    (5, 61, 'denied.faceCard'),
    (5, 62, 'denied.faceCardTimeout'),
    (5, 63, 'passage.facePinFingerprint'),
    (5, 64, 'denied.facePinFingerprint'),
    (5, 65, 'denied.facePinFingerprintTimeout'),
    (5, 66, 'passage.faceCardFingerprint'),
    (5, 67, 'denied.faceCardFingerprint'),
    (5, 68, 'denied.faceCardFingerprintTimeout'),
    (5, 69, 'passage.employeeNoFingerprint'),
    (5, 70, 'denied.employeeNoFingerprint'),
    (5, 71, 'denied.employeeNoFingerprintTimeout'),
    (5, 72, 'passage.employeeNoFingerprintPin'),
    (5, 73, 'denied.employeeNoFingerprintPin'),
    (5, 74, 'denied.employeeNoFingerprintPinTimeout'),
    (5, 75, 'passage.face'),
    (5, 76, 'denied.faceMismatch'),
    (5, 77, 'passage.employeeNoFace'),
    (5, 78, 'denied.employeeNoFace'),
    (5, 79, 'denied.employeeNoFaceTimeout'),
    (5, 80, 'denied.faceUnknown'),
    (5, 81, 'door.firstCardAuthStarted'),
    (5, 82, 'door.firstCardAuthFinished'),
    (5, 94, 'denied.firstCardNotAllowed'),
    (5, 101, 'passage.employeeNoPin'),
    (5, 102, 'denied.employeeNoPin'),
    (5, 103, 'denied.employeeNoPinTimeout'),
    (5, 104, 'denied.livenessFailed'),
    (5, 117, 'denied.doorClosedOrSleeping'),
    (5, 119, 'denied.cardEncryptionFailed'),
    (5, 130, 'button.exitBlocked'),
    (5, 132, 'door.linkedOpenBlocked'),
    (5, 142, 'device.faceModelUpdateFailed'),
    (5, 150, 'denied.pinWrong'),
    (5, 151, 'denied.pinMismatch'),
    (5, 152, 'denied.employeeNoUnknown'),
    (5, 153, 'passage.combined'),
    (5, 154, 'denied.combinedTimeout'),
    (5, 155, 'denied.methodNotAllowed'),
    (5, 156, 'passage.qrCode'),
    (5, 157, 'denied.qrCode'),
    (5, 159, 'passage.bluetooth'),
    (5, 160, 'denied.bluetooth'),
    (5, 162, 'denied.m1CardInvalid'),
    (5, 163, 'denied.cpuCardEncryptionFailed'),
    (5, 164, 'denied.nfcDisabled'),
    (5, 168, 'denied.emCardsDisabled'),
    (5, 169, 'denied.m1CardsDisabled'),
    (5, 170, 'denied.cpuCardsDisabled'),
    (5, 175, 'device.extensionModuleUpdated'),
    (5, 176, 'device.extensionModuleUpdateFailed'),
    (5, 181, 'passage.pin'),
    (5, 193, 'device.occupancyNearlyFull'),
    (5, 201, 'device.interlockDeleteFailed'),
    (5, 208, 'denied.requirementsNotMet'),
    (5, 212, 'denied.verifyCountExceeded'),
    (5, 217, 'denied.qrKeyWrong'),
    (5, 226, 'passage.employeeNo'),
    (5, 227, 'passage.nfc'),
    (5, 228, 'denied.nfc'),
    (5, 229, 'passage.sharedPassword'),
    (5, 2067, 'door.interlockDelay');

-- 3. Строки терминала каждой партиции обоих журналов. Кода нет в таблице —
--    вид неизвестного, как у isapiEventKind: класс тревог ISAPI (major 0x1) —
--    alarm.unknown, остальное — device.unknown. Партиции ищутся по имени
--    родителя и current_schema(), а не через regclass (ADR-0008).
DO $$
DECLARE
    part record;
BEGIN
    FOR part IN
        SELECT c.relname
        FROM pg_inherits i
        JOIN pg_class c ON c.oid = i.inhrelid
        JOIN pg_class p ON p.oid = i.inhparent
        JOIN pg_namespace n ON n.oid = p.relnamespace
        WHERE p.relname IN ('events', 'events_archive') AND n.nspname = current_schema()
        ORDER BY c.relname
    LOOP
        EXECUTE format(
            'UPDATE %I AS e SET "kind" = COALESCE('
            '(SELECT t."kind" FROM "event_kind_translation" t WHERE t."major" = e."major" AND t."minor" = e."minor"), '
            'CASE WHEN e."major" = 1 THEN %L ELSE %L END) '
            'WHERE e."type" IS NULL AND e."kind" IS NULL',
            part.relname, 'alarm.unknown', 'device.unknown'
        );
    END LOOP;
END $$;

-- 4. CHECK events_kind — прежнее тело плюс вид. Имя то же в обеих таблицах:
--    ATTACH PARTITION сопоставляет CHECK партиции с родителем по имени (шаг 235).
--    DROP на родителе снимает и унаследованные копии у партиций, ADD проверяет
--    каждую партицию заново.
ALTER TABLE "events" DROP CONSTRAINT "events_kind";
ALTER TABLE "events" ADD CONSTRAINT "events_kind" CHECK (
    (
        "type" IS NULL
        AND "device_id" IS NOT NULL
        AND "serial_no" IS NOT NULL
        AND "major" IS NOT NULL
        AND "minor" IS NOT NULL
        AND "kind" IS NOT NULL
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
        AND "kind" IS NULL
    )
);

ALTER TABLE "events_archive" DROP CONSTRAINT "events_kind";
ALTER TABLE "events_archive" ADD CONSTRAINT "events_kind" CHECK (
    (
        "type" IS NULL
        AND "device_id" IS NOT NULL
        AND "serial_no" IS NOT NULL
        AND "major" IS NOT NULL
        AND "minor" IS NOT NULL
        AND "kind" IS NOT NULL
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
        AND "kind" IS NULL
    )
);

COMMIT;
