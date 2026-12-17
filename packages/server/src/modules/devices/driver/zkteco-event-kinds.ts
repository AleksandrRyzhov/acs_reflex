/**
 * Перевод кодов событий ZKTeco Push (`event` в rtlog) в виды системы (ADR-0049, ADR-0053).
 * Одномерный код производителя хранится как `major = event`, `minor = 0`.
 */
import type { EventKind } from '@reflex/shared';

/** Нормальные проходы / открытия (appendix 2: 0–19, 200+). */
const PASSAGE: Readonly<Record<number, EventKind>> = {
  0: 'passage.card',
  1: 'passage.card',
  2: 'passage.card',
  3: 'passage.card',
  4: 'passage.superPassword',
  8: 'remote.doorOpened',
  9: 'remote.doorClosed',
  14: 'passage.fingerprint',
  15: 'passage.fingerprint',
  16: 'passage.fingerprint',
  17: 'passage.cardFingerprint',
  18: 'passage.fingerprint',
  19: 'passage.cardFingerprint',
  200: 'door.opened',
  201: 'door.closed',
  202: 'button.exitPressed',
  203: 'passage.multiFactor',
  205: 'remote.doorOpened',
  206: 'device.powerOn',
  207: 'passage.pin',
  208: 'passage.superPassword',
  214: 'device.networkRestored',
  232: 'passage.face',
};

const DENIED: Readonly<Record<number, EventKind>> = {
  20: 'denied.methodNotAllowed',
  21: 'denied.outsideSchedule',
  22: 'denied.outsideSchedule',
  23: 'denied.noPermission',
  24: 'denied.antipassback',
  25: 'denied.interlock',
  27: 'denied.cardUnknown',
  28: 'door.notClosedInTime',
  29: 'denied.expired',
  30: 'denied.cardUnknown',
  31: 'denied.methodNotAllowed',
  33: 'denied.expired',
  34: 'denied.cardUnknown',
  35: 'denied.outsideSchedule',
  38: 'denied.noPermission',
  39: 'denied.noPermission',
  41: 'denied.methodNotAllowed',
  49: 'denied.outsideSchedule',
  50: 'denied.methodNotAllowed',
  53: 'denied.expired',
  61: 'denied.antipassback',
  62: 'denied.noPermission',
};

const ALARM: Readonly<Record<number, EventKind>> = {
  100: 'alarm.caseTampered',
  101: 'alarm.duress',
  102: 'door.forcedOpen',
  103: 'alarm.duress',
  105: 'device.networkLost',
};

/** Уточнение вида по verifytype (appendix 3), если код события общий. */
const BY_VERIFY: Readonly<Record<number, EventKind>> = {
  1: 'passage.fingerprint',
  3: 'passage.pin',
  4: 'passage.card',
  15: 'passage.face',
  16: 'passage.faceFingerprint',
  17: 'passage.facePin',
  18: 'passage.faceCard',
};

export function zktecoEventKind(eventCode: number, verifyType?: number): EventKind {
  if (eventCode >= 100 && eventCode < 200) {
    return ALARM[eventCode] ?? 'alarm.unknown';
  }
  if (eventCode >= 20 && eventCode < 100) {
    return DENIED[eventCode] ?? 'denied.noPermission';
  }
  const base = PASSAGE[eventCode];
  if (base === 'passage.card' || base === 'passage.face' || base === undefined) {
    if (verifyType !== undefined && BY_VERIFY[verifyType] !== undefined) {
      return BY_VERIFY[verifyType]!;
    }
  }
  if (base !== undefined) return base;
  if (eventCode >= 200) return 'device.unknown';
  return 'device.unknown';
}
