import { describe, expect, it } from 'bun:test';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { randomSipPassword, SipPasswordCipher } from './sip-accounts.repository';
import { ManualSipClock } from './sip-clock';
import { SIP_NONCE_TTL_MS, SIP_REALM, SipDigest, sipDigestResponse } from './sip-digest';
import { UI_MESSAGES } from '@reflex/shared';
import { sipRegistrationLine } from './sip-registrar';

function authorization(nonce: string, password: string, username = 'panel'): string {
  const cnonce = 'cnonce';
  const uri = 'sip:127.0.0.1';
  const response = sipDigestResponse({
    username,
    password,
    realm: SIP_REALM,
    nonce,
    method: 'REGISTER',
    uri,
    nc: '00000001',
    cnonce,
  });
  return (
    `Digest username="${username}", realm="${SIP_REALM}", nonce="${nonce}", uri="${uri}", ` +
    `response="${response}", algorithm=MD5, cnonce="${cnonce}", nc=00000001, qop=auth`
  );
}

describe('digest станции', () => {
  const clock = new ManualSipClock();
  clock.nowMs = 1_000_000;
  const digest = new SipDigest(clock);
  const password = 'Abcdefghij123456';

  it('верный ответ', () => {
    const header = digest.challenge('10.0.0.5');
    const nonce = /nonce="([^"]+)"/.exec(header)![1]!;
    expect(digest.verify(authorization(nonce, password), 'REGISTER', password, '10.0.0.5')).toBe(true);
  });

  it('неверный ответ', () => {
    const header = digest.challenge('10.0.0.5');
    const nonce = /nonce="([^"]+)"/.exec(header)![1]!;
    expect(digest.verify(authorization(nonce, password), 'REGISTER', 'wrong-password', '10.0.0.5')).toBe(false);
    expect(digest.verify('Digest username="panel"', 'REGISTER', password, '10.0.0.5')).toBe(false);
    expect(digest.verify('Basic x', 'REGISTER', password, '10.0.0.5')).toBe(false);
  });

  it('чужой адрес с чужим nonce', () => {
    const header = digest.challenge('10.0.0.5');
    const nonce = /nonce="([^"]+)"/.exec(header)![1]!;
    const auth = authorization(nonce, password);
    expect(digest.verify(auth, 'REGISTER', password, '10.0.0.6')).toBe(false);
    expect(digest.verify(authorization('deadbeef', password), 'REGISTER', password, '10.0.0.5')).toBe(false);
  });

  it('просроченный nonce удаляется при новом вызове', () => {
    const local = new ManualSipClock();
    local.nowMs = 1_000_000;
    const fresh = new SipDigest(local);
    fresh.challenge('10.0.0.5');
    fresh.challenge('10.0.0.6');
    expect(fresh.nonceCount).toBe(2);
    local.advance(SIP_NONCE_TTL_MS);
    fresh.challenge('10.0.0.5');
    expect(fresh.nonceCount).toBe(1);
  });

  it('просроченный nonce', () => {
    const header = digest.challenge('10.0.0.5');
    const nonce = /nonce="([^"]+)"/.exec(header)![1]!;
    const auth = authorization(nonce, password);
    clock.advance(SIP_NONCE_TTL_MS);
    expect(digest.verify(auth, 'REGISTER', password, '10.0.0.5')).toBe(false);
    expect(digest.verify(auth, 'REGISTER', password, '10.0.0.5')).toBe(false);
  });
});

describe('пароль учётки SIP', () => {
  const cipher = new SipPasswordCipher(TEST_PIN_MASTER_KEY);

  it('шифр открывается только на своём устройстве, пароль — 16 символов алфавита', () => {
    const encrypted = cipher.encrypt('device-1', 'Abcdefghij123456');
    expect(cipher.decrypt('device-1', encrypted)).toBe('Abcdefghij123456');
    expect(() => cipher.decrypt('device-2', encrypted)).toThrow();
    expect(randomSipPassword()).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(new SipPasswordCipher(Buffer.alloc(32, 2).toString('base64')).keyId).not.toBe(cipher.keyId);
  });
});

describe('строка диагностики SIP', () => {
  it('зарегистрирован до 14:05 и нет регистрации', () => {
    const at = new Date(2026, 0, 2, 14, 5, 30).getTime();
    expect(sipRegistrationLine(at, at - 1000)).toBe(UI_MESSAGES.intercom.sipRegisteredUntil('14:05'));
    expect(sipRegistrationLine(at, at - 1000)).toBe('SIP: зарегистрирован до 14:05');
    expect(sipRegistrationLine(at, at)).toBe('нет регистрации');
    expect(sipRegistrationLine(null, at)).toBe('нет регистрации');
  });
});
