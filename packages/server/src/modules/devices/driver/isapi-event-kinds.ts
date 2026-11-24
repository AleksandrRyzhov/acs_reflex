/**
 * Перевод кодов событий ISAPI (`major`/`minor`) в виды событий системы
 * (ADR-0049). Код производителя дальше драйвера и приёма не уходит: журнал,
 * отчёты и рассылки знают только вид (`EVENT_KINDS` в `shared`).
 *
 * Вложено по `major`, а не плоско `'major:minor'`: minor уникален только внутри
 * своего major (0x400 — «Питание включено» у 0x2 и «Дверь открыта удалённо» у
 * 0x3), а шестнадцатеричные ключи читаются рядом с таблицей
 * docs/iflow/event-codes.md один в один.
 *
 * Состав — не вся таблица производителя (в ней ~700 кодов шлагбаумов, умных
 * замков, лифтов), а коды, которые терминал объявляет в `AcsEvent/capabilities`
 * (recon events/acsEvent-capabilities.json), пары к ним («не прошёл» к «прошёл»)
 * и «самые нужные» из event-codes.md. Код, которого здесь нет, не теряется —
 * см. `isapiEventKind`.
 */
import type { EventKind } from '@reflex/shared';

type KindTable = Readonly<Record<number, Readonly<Record<number, EventKind>>>>;

/** Класс тревог ISAPI: неизвестный код этого класса остаётся тревогой. */
const ISAPI_ALARM_MAJOR = 0x1;

export const ISAPI_EVENT_KINDS: KindTable = {
  // --- 0x1 — тревоги ---
  0x1: {
    0x404: 'alarm.caseTampered',
    0x405: 'alarm.caseTamperRestored',
    0x406: 'alarm.readerTampered',
    0x407: 'alarm.readerTamperRestored',
    0x40a: 'alarm.duress',
    0x40b: 'alarm.eventStorageFull',
    0x40c: 'alarm.cardAttemptsExceeded',
    0x40f: 'alarm.doorModuleTampered',
    0x410: 'alarm.doorModuleTamperRestored',
    0x441: 'alarm.doorPasswordAttemptsExceeded',
    0x442: 'alarm.passageStorageFull',
  },

  // --- 0x2 — неисправности ---
  0x2: {
    0x26: 'device.ipConflict',
    0x27: 'device.networkLost',
    0x400: 'device.powerOn',
    0x401: 'device.powerOff',
    0x407: 'device.networkRestored',
    0x408: 'device.flashError',
    0x409: 'device.readerOffline',
    0x40a: 'device.readerOnline',
    0x40f: 'device.doorModuleOffline',
    0x410: 'device.doorModuleOnline',
    0x428: 'device.menuLocked',
    0x429: 'device.menuUnlocked',
    0x42a: 'device.antipassbackServerLost',
    0x42b: 'device.antipassbackServerRestored',
    0x44f: 'device.interlockServerLost',
    0x450: 'device.interlockServerRestored',
  },

  // --- 0x3 — операции ---
  0x3: {
    0x50: 'device.menuLogin',
    0x5a: 'device.localFirmwareUpgrade',
    0x5d: 'device.localConfigExport',
    0x5e: 'device.localConfigImport',
    0x70: 'device.remoteLogin',
    0x71: 'device.remoteLogout',
    0x76: 'device.remoteConfigRead',
    0x77: 'device.remoteConfigChange',
    0x79: 'device.eventStreamConnected',
    0x7a: 'device.eventStreamDisconnected',
    0x7b: 'device.remoteReboot',
    0x7e: 'device.remoteFirmwareUpgrade',
    0x86: 'device.remoteConfigExport',
    0x87: 'device.remoteConfigImport',
    0xf0: 'device.localActivation',
    0xf1: 'device.remoteActivation',
    0x137: 'device.remoteLoginLocked',
    0x138: 'device.remoteLoginUnlocked',
    0x400: 'remote.doorOpened',
    0x401: 'remote.doorClosed',
    0x402: 'remote.doorAlwaysOpen',
    0x403: 'remote.doorAlwaysClosed',
    0x404: 'device.timeSetRemotely',
    0x405: 'device.timeSyncedNtp',
    0x406: 'device.allCardsDeletedRemotely',
    0x407: 'device.remoteFactoryReset',
    0x40a: 'device.localFactoryReset',
    0x40b: 'device.remoteSnapshot',
    0x40c: 'device.networkSettingsChanged',
    0x40e: 'device.centerSettingsChanged',
    0x419: 'device.remoteArmed',
    0x41a: 'device.remoteDisarmed',
    0x41f: 'device.m1EncryptionCheckOn',
    0x420: 'device.m1EncryptionCheckOff',
    0x421: 'device.nfcDoorOpenOn',
    0x422: 'device.nfcDoorOpenOff',
    0x42f: 'device.localUsersImport',
    0x430: 'device.localUsersExport',
    0x431: 'device.certificateCreated',
    0x432: 'device.certificateUploaded',
    0x433: 'device.certificateDeleted',
    0x436: 'device.qrKeyChanged',
    0x2601: 'device.remoteAdminPasswordReset',
  },

  // --- 0x5 — события доступа ---
  0x5: {
    // Проходы
    0x01: 'passage.card',
    0x02: 'passage.cardPin',
    0x0f: 'passage.multiFactor',
    0x22: 'passage.superPassword',
    0x26: 'passage.fingerprint',
    0x28: 'passage.cardFingerprint',
    0x2b: 'passage.cardFingerprintPin',
    0x2e: 'passage.fingerprintPin',
    0x36: 'passage.faceFingerprint',
    0x39: 'passage.facePin',
    0x3c: 'passage.faceCard',
    0x3f: 'passage.facePinFingerprint',
    0x42: 'passage.faceCardFingerprint',
    0x45: 'passage.employeeNoFingerprint',
    0x48: 'passage.employeeNoFingerprintPin',
    0x4b: 'passage.face',
    0x4d: 'passage.employeeNoFace',
    0x65: 'passage.employeeNoPin',
    0x99: 'passage.combined',
    0x9c: 'passage.qrCode',
    0x9f: 'passage.bluetooth',
    0xb5: 'passage.pin',
    0xe2: 'passage.employeeNo',
    0xe3: 'passage.nfc',
    0xe5: 'passage.sharedPassword',

    // Отказы
    0x03: 'denied.cardPinWrong',
    // Два кода производителя с одним смыслом — один вид.
    0x04: 'denied.cardPinTimeout',
    0x05: 'denied.cardPinTimeout',
    0x06: 'denied.noPermission',
    0x07: 'denied.outsideSchedule',
    0x08: 'denied.expired',
    0x09: 'denied.cardUnknown',
    0x0a: 'denied.antipassback',
    0x0b: 'denied.interlock',
    0x0c: 'denied.cardNotInMultiFactorGroup',
    0x0d: 'denied.multiFactorOutsideTime',
    0x0e: 'denied.superPasswordWrong',
    0x23: 'denied.multiFactorRepeated',
    0x24: 'denied.multiFactorTimeout',
    0x27: 'denied.fingerprintMismatch',
    0x29: 'denied.cardFingerprint',
    0x2a: 'denied.cardFingerprintTimeout',
    0x2c: 'denied.cardFingerprintPin',
    0x2d: 'denied.cardFingerprintPinTimeout',
    0x2f: 'denied.fingerprintPin',
    0x30: 'denied.fingerprintPinTimeout',
    0x31: 'denied.fingerprintUnknown',
    0x37: 'denied.faceFingerprint',
    0x38: 'denied.faceFingerprintTimeout',
    0x3a: 'denied.facePin',
    0x3b: 'denied.facePinTimeout',
    0x3d: 'denied.faceCard',
    0x3e: 'denied.faceCardTimeout',
    0x40: 'denied.facePinFingerprint',
    0x41: 'denied.facePinFingerprintTimeout',
    0x43: 'denied.faceCardFingerprint',
    0x44: 'denied.faceCardFingerprintTimeout',
    0x46: 'denied.employeeNoFingerprint',
    0x47: 'denied.employeeNoFingerprintTimeout',
    0x49: 'denied.employeeNoFingerprintPin',
    0x4a: 'denied.employeeNoFingerprintPinTimeout',
    0x4c: 'denied.faceMismatch',
    0x4e: 'denied.employeeNoFace',
    0x4f: 'denied.employeeNoFaceTimeout',
    0x50: 'denied.faceUnknown',
    0x5e: 'denied.firstCardNotAllowed',
    0x66: 'denied.employeeNoPin',
    0x67: 'denied.employeeNoPinTimeout',
    0x68: 'denied.livenessFailed',
    0x75: 'denied.doorClosedOrSleeping',
    0x77: 'denied.cardEncryptionFailed',
    0x96: 'denied.pinWrong',
    0x97: 'denied.pinMismatch',
    0x98: 'denied.employeeNoUnknown',
    0x9a: 'denied.combinedTimeout',
    0x9b: 'denied.methodNotAllowed',
    0x9d: 'denied.qrCode',
    0xa0: 'denied.bluetooth',
    0xa2: 'denied.m1CardInvalid',
    0xa3: 'denied.cpuCardEncryptionFailed',
    0xa4: 'denied.nfcDisabled',
    0xa8: 'denied.emCardsDisabled',
    0xa9: 'denied.m1CardsDisabled',
    0xaa: 'denied.cpuCardsDisabled',
    0xd0: 'denied.requirementsNotMet',
    0xd4: 'denied.verifyCountExceeded',
    0xd9: 'denied.qrKeyWrong',
    0xe4: 'denied.nfc',

    // Кнопка выхода
    0x17: 'button.exitPressed',
    0x18: 'button.exitReleased',
    0x82: 'button.exitBlocked',

    // Дверь
    0x11: 'door.firstCardModeOn',
    0x12: 'door.firstCardModeOff',
    0x13: 'door.alwaysOpenOn',
    0x14: 'door.alwaysOpenOff',
    0x15: 'door.lockOpened',
    0x16: 'door.lockClosed',
    0x19: 'door.opened',
    0x1a: 'door.closed',
    0x1b: 'door.forcedOpen',
    0x1c: 'door.notClosedInTime',
    0x1f: 'door.alwaysClosedOn',
    0x20: 'door.alwaysClosedOff',
    0x51: 'door.firstCardAuthStarted',
    0x52: 'door.firstCardAuthFinished',
    0x84: 'door.linkedOpenBlocked',
    0x813: 'door.interlockDelay',

    // Домофон: нажата кнопка «Центр» (разведка 173, Д2)
    0x33: 'intercom.centerCall',

    // Удалённое управление
    0x21: 'remote.doorOpenedMultiFactor',

    // Прочее
    0x10: 'device.multiFactorStepAccepted',
    0x8e: 'device.faceModelUpdateFailed',
    0xaf: 'device.extensionModuleUpdated',
    0xb0: 'device.extensionModuleUpdateFailed',
    0xc1: 'device.occupancyNearlyFull',
    0xc9: 'device.interlockDeleteFailed',
  },
};

/**
 * Вид события по коду ISAPI. Неизвестный код — не повод терять событие:
 * класс тревог (major 0x1) остаётся тревогой (`alarm.unknown`), остальное —
 * `device.unknown`. Сам код остаётся в сырых колонках строки — по нему такие
 * строки переводятся заново, когда код попадёт в таблицу (ADR-0049).
 */
export function isapiEventKind(major: number, minor: number): EventKind {
  const minors = Object.hasOwn(ISAPI_EVENT_KINDS, major) ? ISAPI_EVENT_KINDS[major]! : null;
  if (minors !== null && Object.hasOwn(minors, minor)) return minors[minor]!;
  return major === ISAPI_ALARM_MAJOR ? 'alarm.unknown' : 'device.unknown';
}
