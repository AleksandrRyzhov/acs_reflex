import type { DeviceCapabilitiesRow } from '../connection/device-capabilities';

/**
 * Стартовые лимиты SpeedFace V5L до разведки (ADR-0053).
 * Уточняются на живом терминале и тогда перезаписываются.
 */
export function zktecoDefaultCapabilities(firmwareVersion = ''): DeviceCapabilitiesRow {
  return {
    firmwareVersion,
    maxPersons: 10_000,
    maxCards: 50_000,
    maxFaces: 10_000,
    maxCardsPerPerson: 5,
    templateNoFirst: 1,
    templateNoLast: 99,
    employeeNoMaxLength: 9,
    nameMaxBytes: 64,
    validMinDate: '2000-01-01',
    validMaxDate: '2037-12-31',
    userSearchPageSize: 50,
    userDeleteBatchSize: 50,
    faceMaxBytes: 200_000,
    eventPageSize: null,
    supportsSerialNoSearch: false,
    supportsSubscribeEvent: false,
    subscribeSlots: null,
    supportsCaptureFace: false,
    supportsCaptureCard: false,
    supportsManualTime: true,
    supportsNtpTime: true,
    doorOpenDurationMin: 1,
    doorOpenDurationMax: 254,
    doorAlarmTimeoutMin: null,
    doorAlarmTimeoutMax: null,
    supportsShowName: true,
    rtspPort: null,
    talkTimeSeconds: null,
    videoChannel: null,
    options: [],
    ranges: [],
  };
}
