import type { JournalEventType } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';

/**
 * What a committed journal entry means for the terminals (step 109, ADR-0020):
 *
 * - `none` — nothing that goes to a terminal changed;
 * - `persona` — this employee, on every device (a group change removes them
 *   from the old group's devices and adds them on the new one's: the targeted
 *   reconcile filters both sides by the id, ADR-0019, п. 6);
 * - `device` — everything on this device;
 * - `all` — everything on every device.
 */
export type SyncRule = 'none' | 'persona' | 'device' | 'all';

/**
 * Every journal type, decided once. A `Record` over the whole union, not a
 * list of the interesting ones: a new type does not compile until someone
 * says whether it concerns the terminals — a forgotten one would otherwise
 * wait for the 5-minute safety reconcile, a revocation included.
 *
 * What a terminal carries is ADR-0018: name, validity, group template (the
 * group's schedule), cards, pin, face. Department, position, plates, phone
 * are not there — their changes are `none` (ADR-0019, «Последствия»).
 */
export const SYNC_RULES: Readonly<Record<JournalEventType, SyncRule>> = {
  'auth.loginSucceeded': 'none',
  'auth.loginFailed': 'none',
  'auth.logout': 'none',
  'auth.sessionRevoked': 'none',
  'auth.tooManyAttempts': 'none',
  'auth.accountLocked': 'none',

  'user.created': 'none',
  'user.updated': 'none',
  'user.deleted': 'none',
  'user.permissionsChanged': 'none',
  'user.passwordChanged': 'none',
  'user.deactivated': 'none',

  'position.created': 'none',
  'position.updated': 'none',
  'position.deleted': 'none',

  'department.created': 'none',
  'department.updated': 'none',
  'department.deleted': 'none',
  'department.moved': 'none',
  'department.movedToRoot': 'none',

  // A new schedule is in no group yet; one in use cannot be deleted (Restrict).
  'schedule.created': 'none',
  // The templates of the groups using it, on the devices of those groups.
  'schedule.updated': 'all',
  'schedule.deleted': 'none',

  // Devices of a group, its schedule, its members: the whole picture moves,
  // including a device the group just left — so every device, not the group's.
  'accessGroup.created': 'all',
  'accessGroup.updated': 'all',
  'accessGroup.deleted': 'all',

  // Зона без дверей терминалам ничего не меняет; используемую скрыть нельзя.
  'territory.created': 'none',
  'territory.updated': 'none',
  'territory.deleted': 'none',
  'territory.restored': 'none',

  // Not adopted yet: nothing is written to it.
  'device.created': 'none',
  'device.updated': 'device',
  // Clearing the terminal before deletion is its own step (plan, «Удаление устройства»).
  'device.deleted': 'none',
  // Connection changes: the trigger reconciles on every (re)connection by
  // itself (onlineSince), not by the journal.
  'device.connectionChanged': 'none',
  'device.connectionLost': 'none',
  'device.connectionRestored': 'none',
  'device.authFailed': 'none',
  'device.identityMismatch': 'none',
  'device.certificateMismatch': 'none',
  'device.replacementConfirmed': 'device',
  'device.enabled': 'device',
  'device.disabled': 'none',
  'device.adopted': 'device',
  'device.adoptedKeepingOwn': 'device',
  'device.cleared': 'device',
  'device.foreignPersonsRemoved': 'none',
  'device.eventLogReset': 'none',
  'device.eventsGap': 'none',
  'device.clockCorrected': 'none',
  'device.doorControlled': 'none',
  'device.rebooted': 'none',
  'device.networkChanged': 'none',
  'device.settingsChanged': 'none',
  // С шага 137 зона двери решает, кого она пускает (ADR-0026); до него — лишний
  // раунд одного устройства, безвредно.
  'device.placementChanged': 'device',
  'device.fullResyncRequested': 'device',

  'persona.created': 'persona',
  'persona.updated': 'persona',
  'persona.deleted': 'persona',
  'persona.restored': 'persona',
  // One entry for the whole operation, no employee in it (step 76): everything.
  'persona.bulkUpdated': 'all',
  'persona.bulkDeleted': 'all',
  'persona.cardAssigned': 'persona',
  'persona.cardRevoked': 'persona',
  'persona.plateAssigned': 'none',
  'persona.plateRevoked': 'none',
  'persona.pinSet': 'persona',
  'persona.pinCleared': 'persona',
  'persona.photoChanged': 'persona',
  // Written by the sync itself about a refusal it already recorded: nothing new
  // to send — a signal here would only replay the same refusal.
  'persona.photoRejected': 'none',
  // The photo is gone: terminals that took the face must drop it.
  'persona.photoDiscarded': 'persona',

  'report.exported': 'none',
  'reportPreset.created': 'none',
  'reportPreset.updated': 'none',
  'reportPreset.deleted': 'none',

  'workSchedule.created': 'none',
  'workSchedule.updated': 'none',
  'workSchedule.deleted': 'none',

  // Calendar and absences only feed the timesheet (step 149): nothing on a terminal.
  'holiday.saved': 'none',
  'holiday.deleted': 'none',
  'holiday.fixedAdded': 'none',
  'absence.created': 'none',
  'absence.updated': 'none',
  'absence.deleted': 'none',
  // Work schedule assignments (step 150): timesheet only, the terminal does not know shifts.
  'workScheduleAssignment.saved': 'none',
  'workScheduleAssignment.deleted': 'none',

  'system.activated': 'none',
  'system.licenseReplaced': 'none',
  'system.started': 'none',
  'system.clockConfirmed': 'none',
  // Сроки хранения файлов сервера (шаг 232) терминалов не касаются.
  'storage.settingsChanged': 'none',
  // Перенос месяца журнала в архив и возврат (шаг 235) терминалов не касаются.
  'journal.monthArchived': 'none',
  'journal.monthRestored': 'none',

  // Рассылки (этап 5) терминалов не касаются.
  'telegram.botSaved': 'none',
  'mail.settingsSaved': 'none',
  'mail.testSent': 'none',
  'notificationRecipient.created': 'none',
  'notificationRecipient.updated': 'none',
  'notificationRecipient.deleted': 'none',
  'notificationRecipient.linkIssued': 'none',
  'notificationRecipient.codeSent': 'none',
  'notificationRecipient.emailChanged': 'none',
  'notificationRecipient.unlinked': 'none',
  'notificationRecipient.linked': 'none',
  'notificationRecipient.confirmed': 'none',
  'notificationRecipient.rejected': 'none',
  'notificationRecipient.lost': 'none',
  'notificationRecipient.botReplaced': 'none',
  'notificationRule.created': 'none',
  'notificationRule.updated': 'none',
  'notificationRule.deleted': 'none',
  'notificationRule.toggled': 'none',
  'reportDelivery.created': 'none',
  'reportDelivery.updated': 'none',
  'reportDelivery.deleted': 'none',
  'reportDelivery.toggled': 'none',
  'reportDelivery.runRequested': 'none',
  // Видео терминала (шаг 175) терминал не меняет.
  'intercom.videoOpened': 'none',
  // Разговор (шаг 176) — тоже: канал звука открывается и закрывается мимо сверки.
  'intercom.talkStarted': 'none',
  'intercom.talkEnded': 'none',
  // Справочник номеров людей на терминале не меняет (шаг 214): его заливает
  // IntercomPhonebookSync. Будить сверку людей нельзя — смена адресата не
  // должна трогать терминал.
  'intercom.numberCreated': 'none',
  'intercom.numberUpdated': 'none',
  'intercom.numberDeleted': 'none',
  'intercom.centerChanged': 'none',
  // Вызов (шаг 215) людей и карты на терминале не меняет.
  'intercom.callAnswered': 'none',
  'intercom.callEnded': 'none',
  'intercom.callMissed': 'none',
  'intercom.callDoorOpened': 'none',
};

/** What one committed transaction asks of the devices. */
export type SyncSignal = {
  /** Every device, everything. */
  readonly all: boolean;
  /** These devices, everything. */
  readonly deviceIds: ReadonlySet<string>;
  /** These employees, on every device. */
  readonly personaIds: ReadonlySet<string>;
};

/**
 * Folds the entries of one `audit.committed` into what to reconcile. An entry
 * whose rule needs an id it does not carry widens to `all`: reconciling too
 * much costs a query, too little leaves a terminal letting someone in.
 */
export function syncSignalOf(entries: readonly AuditCommittedEntry[]): SyncSignal {
  let all = false;
  const deviceIds = new Set<string>();
  const personaIds = new Set<string>();
  for (const entry of entries) {
    switch (SYNC_RULES[entry.type]) {
      case 'none':
        break;
      case 'persona':
        if (entry.personaId === null) all = true;
        else personaIds.add(entry.personaId);
        break;
      case 'device':
        if (entry.deviceId === null) all = true;
        else deviceIds.add(entry.deviceId);
        break;
      case 'all':
        all = true;
        break;
    }
  }
  return { all, deviceIds, personaIds };
}

/** Nothing in the signal concerns a terminal. */
export function isEmptySignal(signal: SyncSignal): boolean {
  return !signal.all && signal.deviceIds.size === 0 && signal.personaIds.size === 0;
}
