import { describe, expect, it } from 'bun:test';
import { sessionCookieOptions } from './session-cookie';

describe('sessionCookieOptions', () => {
  it('всегда httpOnly, SameSite=Strict и путь /', () => {
    for (const production of [true, false]) {
      for (const requestSecure of [true, false]) {
        const options = sessionCookieOptions({ production, requestSecure });
        expect(options.httpOnly).toBe(true);
        expect(options.sameSite).toBe('strict');
        expect(options.path).toBe('/');
      }
    }
  });

  it('production — Secure даже если прокси не передал HTTPS', () => {
    expect(sessionCookieOptions({ production: true, requestSecure: false }).secure).toBe(true);
  });

  it('разработка по http — без Secure, по https — с ним', () => {
    expect(sessionCookieOptions({ production: false, requestSecure: false }).secure).toBe(false);
    expect(sessionCookieOptions({ production: false, requestSecure: true }).secure).toBe(true);
  });
});
