import { describe, expect, test } from 'bun:test';
import { INTERCOM_NOTIFICATION_TRIGGERS, type NotificationRuleItem } from '@reflex/shared';
import { initialRuleValues, kindOf, offeredKindTriggers, offeredTriggerKinds, toRuleDto, TRIGGER_KINDS } from './rule-form';
import { RULE_TEMPLATES, visibleRuleTemplates } from './rule-templates';

const OFF = { intercom: false };
const ON = { intercom: true };

const CALL_RULE: NotificationRuleItem = {
  id: 'r1',
  name: 'Вызовы — охране',
  enabled: true,
  triggers: ['intercomCall'],
  personas: [],
  departments: [],
  devices: [{ id: 'd1', name: 'Проходная' }],
  territories: [],
  numbers: [{ id: 'n1', number: '100', name: 'Охрана' }],
  activeSchedule: null,
  attachPhoto: true,
  offlineMinutes: 5,
  emailMode: 'immediate',
  emailDigestMinutes: 15,
  recipients: [{ id: 'p1', name: 'Пост', channel: 'telegram', status: 'active' }],
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
};

const offeredTriggers = (features: { intercom: boolean }, kept: NotificationRuleItem['triggers'] = []) =>
  TRIGGER_KINDS.flatMap((kind) => offeredKindTriggers(kind, features, kept));

describe('события рассылок по функциям', () => {
  test('выключена — события вызовов не предлагаются; выбранное раньше остаётся', () => {
    // Новое правило: ни вида «Домофон», ни событий вызова, ни шаблона «Вызовы домофона».
    expect(offeredTriggerKinds(OFF, [])).not.toContain(kindOf(['intercomCall']));
    expect(offeredTriggers(OFF).some((trigger) => INTERCOM_NOTIFICATION_TRIGGERS.has(trigger))).toBe(false);
    expect(visibleRuleTemplates(OFF).map((template) => template.key)).not.toContain('intercom');

    // Сохранённое правило с вызовом: вид и событие на месте, сохранение уносит событие и номера.
    const kept = CALL_RULE.triggers;
    expect(offeredTriggerKinds(OFF, kept)).toContain(kindOf(kept));
    expect(offeredKindTriggers(kindOf(kept), OFF, kept)).toEqual(['intercomCall']);
    const dto = toRuleDto(initialRuleValues(CALL_RULE));
    expect(dto.triggers).toEqual(['intercomCall']);
    expect(dto.numberIds).toEqual(['n1']);
    expect(dto.deviceIds).toEqual(['d1']);
  });

  test('включена — все виды, события и шаблоны как в каталоге', () => {
    expect(offeredTriggerKinds(ON, [])).toEqual([...TRIGGER_KINDS]);
    expect(offeredTriggers(ON)).toEqual(expect.arrayContaining(['intercomCall', 'intercomMissed']));
    expect(visibleRuleTemplates(ON)).toEqual([...RULE_TEMPLATES]);
  });
});
