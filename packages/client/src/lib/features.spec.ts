import { describe, expect, test } from 'bun:test';
import { ACS_JOURNAL_TYPES, journalEventTypes, ALL_PERMISSIONS, NOTIFICATION_TRIGGERS, type NotificationTrigger } from '@reflex/shared';
import { isFeatureOn, journalTypeFeature, notificationTriggerFeature } from './features';

describe('принадлежность функциям (ADR-0052)', () => {
  test('журнал: «Домофон» терминала и записи домофонии — домофония, в том числе видео под devices.view', () => {
    expect(journalTypeFeature('acs.intercom')).toBe('intercom');
    expect(journalTypeFeature('acs.passage')).toBeNull();
    expect(journalTypeFeature('intercom.videoOpened')).toBe('intercom');
    expect(journalTypeFeature('intercom.callMissed')).toBe('intercom');
    expect(journalTypeFeature('device.created')).toBeNull();

    // Фильтр журнала при выключенной домофонии: ни одного типа домофонии среди предложенных.
    const offered = [...ACS_JOURNAL_TYPES, ...journalEventTypes(new Set(ALL_PERMISSIONS))].filter((type) =>
      isFeatureOn(journalTypeFeature(type), { intercom: false }),
    );
    expect(offered.some((type) => type === 'acs.intercom' || type.startsWith('intercom.'))).toBe(false);
  });

  test('рассылки: события вызова — домофония, остальные ничьи', () => {
    const triggers = Object.keys(NOTIFICATION_TRIGGERS) as NotificationTrigger[];
    const intercom = triggers.filter((trigger) => notificationTriggerFeature(trigger) === 'intercom');
    expect(intercom.sort()).toEqual(['intercomCall', 'intercomMissed']);
  });
});
