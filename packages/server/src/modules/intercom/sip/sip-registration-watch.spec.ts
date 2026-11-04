import { describe, expect, it } from 'bun:test';
import { SipRegistrationWatch, SIP_REGISTRATION_GRACE_MS } from './sip-registration-watch';

describe('нет SIP-регистрации дольше 2×expires', () => {
  it('сразу после пропажи — ещё нет, ровно через срок — да, регистрация сбрасывает', () => {
    const watch = new SipRegistrationWatch();
    watch.observe('d1', true, 0);
    expect(watch.stale(SIP_REGISTRATION_GRACE_MS - 1)).toBe(false);
    expect(watch.stale(SIP_REGISTRATION_GRACE_MS)).toBe(true);

    watch.observe('d1', false, SIP_REGISTRATION_GRACE_MS);
    expect(watch.stale(SIP_REGISTRATION_GRACE_MS * 2)).toBe(false);
  });

  it('устройство, которое больше не наблюдаем, проблему не держит', () => {
    const watch = new SipRegistrationWatch();
    watch.observe('d1', true, 0);
    watch.retain([]);
    expect(watch.stale(SIP_REGISTRATION_GRACE_MS)).toBe(false);
  });
});
