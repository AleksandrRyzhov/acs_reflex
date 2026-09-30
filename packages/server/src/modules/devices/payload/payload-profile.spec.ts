import { describe, expect, it } from 'bun:test';
import { payloadProfileKey, terminalPayloadProfile, type TerminalPayloadProfile } from './payload-profile';

const ROW = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMinDate: '2000-01-01', validMaxDate: '2037-12-31' };

describe('terminalPayloadProfile', () => {
  it('профиль из строки device_capabilities', () => {
    expect(terminalPayloadProfile(ROW)).toEqual({
      profile: { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' },
    });
  });

  it('терминал не сообщил лимит — профиля нет, названо чего не хватает (лимит не угадывается)', () => {
    expect(terminalPayloadProfile({ ...ROW, nameMaxBytes: null })).toEqual({ profile: null, missing: ['UserInfo.name'] });
    expect(terminalPayloadProfile({ employeeNoMaxLength: null, nameMaxBytes: null, validMinDate: '2000-01-01', validMaxDate: null })).toEqual({
      profile: null,
      missing: ['UserInfo.employeeNo', 'UserInfo.name', 'UserInfo.Valid'],
    });
  });
});

describe('payloadProfileKey', () => {
  const base: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };

  it('ключ стабилен', () => {
    expect(payloadProfileKey(base)).toBe('employeeNo=32;name=128;validMin=2000-01-01;validMax=2037-12-31');
  });

  // Каждый лимит, который читают сборщики, меняет ключ — иначе новая прошивка
  // с другим лимитом не перезаписала бы людей.
  it('меняется от каждого поля профиля', () => {
    const variants: TerminalPayloadProfile[] = [
      { ...base, employeeNoMaxLength: 16 },
      { ...base, nameMaxBytes: 64 },
      { ...base, validMin: '2010-01-01' },
      { ...base, validMax: '2030-12-31' },
    ];
    const keys = new Set([base, ...variants].map(payloadProfileKey));
    expect(keys.size).toBe(variants.length + 1);
  });
});
