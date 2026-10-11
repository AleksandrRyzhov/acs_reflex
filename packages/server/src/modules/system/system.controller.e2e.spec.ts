import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { SystemInfo } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

/** Раздел «Система» (аудит 2026-10): версия, лицензия, часы — под `system.view`. */
describe('SystemController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('system');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без сессии — 401, без права — 403', async () => {
    expect((await e2e.anonymous().get('/system')).status).toBe(401);
    const stranger = await e2e.operator(['devices.view']);
    expect((await stranger.get('/system')).status).toBe(403);
  });

  it('с system.view: версия, лицензия активированной системы, часовой пояс и время сервера', async () => {
    const admin = await e2e.operator(['system.view']);
    const before = Date.now();
    const res = await admin.get<SystemInfo>('/system');

    expect(res.status).toBe(200);
    expect(res.body.version).toBeString();
    expect(res.body.timeZone).toBeString();
    expect(Date.parse(res.body.serverTime)).toBeGreaterThanOrEqual(before - 1000);
    expect(res.body.license).toMatchObject({ degraded: false, restricted: false, graceDaysLeft: null });
    expect(res.body.license!.licenseId).toStartWith('LIC-TEST-SYSTEM');
    // В тестах BACKUP_STATUS_FILE не задан — бэкап здесь не ведётся.
    expect(res.body.backup).toEqual({ configured: false });
  });
});
