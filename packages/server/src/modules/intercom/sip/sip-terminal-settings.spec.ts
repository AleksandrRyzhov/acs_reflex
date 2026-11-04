import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { parseXml } from '../../devices/isapi/xml';
import { planCallPriority, planSip, sipDisplayName, type SipDesired } from './sip-terminal-settings';

const SAMPLE = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');

const desired: SipDesired = {
  registrar: '203.0.113.10',
  port: 5060,
  username: 'rx000042',
  password: 'abcdefghijklmnop',
  displayName: 'reflex',
};

describe('SIP и приоритет вызова терминала', () => {
  it('латиница остаётся, кириллица — reflex', () => {
    expect(sipDisplayName('Door 1')).toBe('Door 1');
    expect(sipDisplayName('  Главный вход  ')).toBe('reflex');
    expect(sipDisplayName('')).toBe('reflex');
  });

  it('образец SIP/1 без пароля требует заливки, повтор без пароля — нет', () => {
    const sample = parseXml(readFileSync(join(SAMPLE, 'intercom/read/sip-1.xml'), 'utf8'));
    const update = planSip(sample, desired);
    expect(update).toContain('<password>abcdefghijklmnop</password>');
    expect(update).toContain('<registrar>203.0.113.10</registrar>');
    expect(update).toContain('<userName>rx000042</userName>');

    const written = parseXml(update!);
    const standard = written.child('Standard')!;
    standard.children = standard.children.filter((node) => typeof node === 'string' || node.localName !== 'password');
    expect(planSip(written, desired)).toBeNull();
  });

  it('приоритет образца не пишем, VoIP первым — возвращаем умолчание', () => {
    const sample = JSON.parse(readFileSync(join(SAMPLE, 'intercom/read/callPriority.json'), 'utf8'));
    expect(planCallPriority(sample)).toBeNull();

    const voipFirst = structuredClone(sample);
    voipFirst.CallPriority.Priorities[1].priority = 0;
    voipFirst.CallPriority.Priorities[0].priority = 1;
    const update = planCallPriority(voipFirst);
    expect(update).not.toBeNull();
    const restored = JSON.parse(update!);
    expect(restored.CallPriority.Priorities[0].targets.unitType).toEqual(['platform', 'indoor']);
    expect(restored.CallPriority.Priorities[0].priority).toBe(0);
    expect(restored.CallPriority.Priorities[1].targets.unitType).toEqual(['VoIP']);
    expect(restored.CallPriority.Priorities[1].priority).toBe(1);
  });
});
