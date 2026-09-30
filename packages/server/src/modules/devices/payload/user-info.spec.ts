import { describe, expect, it } from 'bun:test';
import type { TerminalPayloadProfile } from './payload-profile';
import { buildTerminalUser, userInfoSetUpBody, type TerminalUserInput } from './user-info';

// F-KD-3323PMC (recon В8), as `terminalPayloadProfile` would give it.
const PROFILE: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };

const ivanov: TerminalUserInput = {
  terminalNo: 42,
  lastName: 'Иванов',
  firstName: 'Иван',
  middleName: 'Иванович',
  validFrom: '2026-01-15',
  validUntil: null,
  templateNo: 3,
  hasPin: true,
};

// A test value, not a real pin; the assertions below make sure it never leaks.
const TEST_PIN = '5813';

describe('buildTerminalUser', () => {
  it('UserInfo из полей сотрудника, номер шаблона — на этом устройстве', () => {
    expect(buildTerminalUser(ivanov, PROFILE).userInfo).toEqual({
      employeeNo: '42',
      name: 'Иванов Иван Иванович',
      userType: 'normal',
      Valid: { enable: true, beginTime: '2026-01-15T00:00:00', endTime: '2037-12-31T23:59:59', timeType: 'local' },
      doorRight: '1',
      RightPlan: [{ doorNo: 1, planTemplateNo: '3' }],
    });
  });

  it('лимиты — из профиля устройства: имя сокращается по его лимиту байт', () => {
    const narrow = { ...PROFILE, nameMaxBytes: 24 };
    expect(buildTerminalUser(ivanov, narrow).userInfo.name).toBe('Иванов И.И.');
  });

  it('в собранном сотруднике нет пина — только признак', () => {
    const user = buildTerminalUser(ivanov, PROFILE);
    expect(user.hasPin).toBe(true);
    expect('password' in user.userInfo).toBe(false);
    expect(JSON.stringify(user)).not.toContain(TEST_PIN);
  });

  it('номер шаблона — положительное целое', () => {
    expect(() => buildTerminalUser({ ...ivanov, templateNo: 0 }, PROFILE)).toThrow(RangeError);
    expect(() => buildTerminalUser({ ...ivanov, templateNo: 2.5 }, PROFILE)).toThrow(RangeError);
  });
});

describe('userInfoSetUpBody', () => {
  const withPin = buildTerminalUser(ivanov, PROFILE);
  const withoutPin = buildTerminalUser({ ...ivanov, hasPin: false }, PROFILE);

  it('пин подставляется в тело открытым текстом, в поле password (В8)', () => {
    const body = JSON.parse(userInfoSetUpBody(withPin, TEST_PIN)) as { UserInfo: Record<string, unknown> };
    expect(body.UserInfo.password).toBe(TEST_PIN);
    expect(body.UserInfo.employeeNo).toBe('42');
  });

  it('нет пина — password: "" (снимает пин), а не отсутствие поля (оставило бы прежний)', () => {
    const body = JSON.parse(userInfoSetUpBody(withoutPin, null)) as { UserInfo: Record<string, unknown> };
    expect(body.UserInfo).toHaveProperty('password', '');
  });

  it('пин есть, но расшифровать нечем (шаг 115) — "" допустимо', () => {
    const body = JSON.parse(userInfoSetUpBody(withPin, null)) as { UserInfo: Record<string, unknown> };
    expect(body.UserInfo.password).toBe('');
  });

  it('пин для сотрудника без пина — ошибка программы', () => {
    expect(() => userInfoSetUpBody(withoutPin, TEST_PIN)).toThrow(RangeError);
  });

  it('недопустимый пин — ошибка без значения пина в тексте', () => {
    for (const bad of ['12', '123456789', '12a4', ' 1234']) {
      let message = '';
      try {
        userInfoSetUpBody(withPin, bad);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(bad.trim());
    }
  });

  it('ошибка про «пин без пина» тоже не содержит пина', () => {
    try {
      userInfoSetUpBody(withoutPin, TEST_PIN);
    } catch (error) {
      expect((error as Error).message).not.toContain(TEST_PIN);
    }
  });
});
