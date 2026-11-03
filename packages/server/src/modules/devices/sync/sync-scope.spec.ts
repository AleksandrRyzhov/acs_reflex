import { describe, expect, it } from 'bun:test';
import type { JournalEventType } from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { isEmptySignal, syncSignalOf } from './sync-scope';

function entry(type: JournalEventType, ids: Partial<Omit<AuditCommittedEntry, 'type'>> = {}): AuditCommittedEntry {
  return { type, personaId: null, accessGroupId: null, deviceId: null, scheduleId: null, eventKey: { occurredAt: new Date(0), id: 0n }, ...ids };
}

describe('область сигнала audit.committed', () => {
  it('изменение сотрудника — только он, на всех устройствах', () => {
    const signal = syncSignalOf([entry('persona.cardRevoked', { personaId: 'p1' }), entry('persona.pinSet', { personaId: 'p2' })]);
    expect(signal.all).toBe(false);
    expect([...signal.personaIds]).toEqual(['p1', 'p2']);
    expect(signal.deviceIds.size).toBe(0);
  });

  it('массовая операция без сотрудников — все устройства', () => {
    expect(syncSignalOf([entry('persona.bulkDeleted')]).all).toBe(true);
    expect(syncSignalOf([entry('persona.bulkUpdated', { accessGroupId: 'g' })]).all).toBe(true);
  });

  it('тип сотрудника без идентификатора расширяется до «все», а не теряется', () => {
    expect(syncSignalOf([entry('persona.updated')]).all).toBe(true);
  });

  it('группа доступа и изменение расписания — все устройства', () => {
    expect(syncSignalOf([entry('accessGroup.updated', { accessGroupId: 'g' })]).all).toBe(true);
    expect(syncSignalOf([entry('schedule.updated', { scheduleId: 's' })]).all).toBe(true);
    expect(syncSignalOf([entry('intercom.numberUpdated')]).all).toBe(true);
    expect(syncSignalOf([entry('intercom.numberDeleted')]).all).toBe(true);
  });

  it('принятие устройства — оно одно, целиком', () => {
    const signal = syncSignalOf([entry('device.adopted', { deviceId: 'd1' })]);
    expect(signal.all).toBe(false);
    expect([...signal.deviceIds]).toEqual(['d1']);
  });

  it('то, чего нет на терминале, сверку не запускает', () => {
    const signal = syncSignalOf([
      entry('auth.loginSucceeded'),
      entry('department.updated'),
      entry('position.updated'),
      entry('persona.plateAssigned', { personaId: 'p1' }),
      entry('device.eventsGap', { deviceId: 'd1' }),
      entry('device.connectionRestored', { deviceId: 'd1' }),
      entry('intercom.centerChanged'),
    ]);
    expect(isEmptySignal(signal)).toBe(true);
  });
});
