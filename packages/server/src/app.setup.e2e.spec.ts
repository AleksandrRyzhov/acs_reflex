import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse } from '@reflex/shared';
import { PasswordService } from './modules/auth/password.service';
import { createE2eApp, type E2eApp } from './testing/e2e-app';

/**
 * Сервер за nginx (deploy/nginx/nginx.conf): nginx и сервер на одной машине,
 * сервер видит все запросы с 127.0.0.1, а адрес клиента и схему — в
 * X-Forwarded-For / X-Forwarded-Proto. Тест ходит с loopback, как nginx.
 */
describe('Сервер за обратным прокси (e2e)', () => {
  let e2e: E2eApp;
  let login: string;

  beforeAll(async () => {
    e2e = await createE2eApp('reverse-proxy');
    const user = await e2e.prisma.user.create({
      data: {
        login: 'proxy-operator',
        passwordHash: await new PasswordService().hash('Passw0rd!'),
        displayName: 'Оператор за прокси',
        isActive: true,
      },
    });
    login = user.login;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  function attempt(password: string, headers: Record<string, string>): Promise<Response> {
    return e2e.anonymous().raw('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ login, password }),
    });
  }

  it('лимит входов считается по адресу клиента из X-Forwarded-For, а не по адресу nginx', async () => {
    const attacker = { 'x-forwarded-for': '203.0.113.7' };
    // Лимит вне development — 5 попыток за 15 минут (шаг 24).
    for (let i = 0; i < 5; i += 1) {
      expect((await attempt('wrong-password', attacker)).status).toBe(401);
    }
    const blocked = await attempt('wrong-password', attacker);
    expect(((await blocked.json()) as ErrorResponse).code).toBe('auth.tooManyAttempts');

    // Без доверия к прокси все были бы 127.0.0.1 и делили бы один счётчик.
    const colleague = await attempt('Passw0rd!', { 'x-forwarded-for': '203.0.113.8' });
    expect(colleague.status).toBe(200);
    const session = await e2e.prisma.session.findFirstOrThrow({ where: { user: { login } } });
    expect(session.ipAddress).toBe('203.0.113.8');
  });

  it('за HTTPS (X-Forwarded-Proto: https) cookie сессии — Secure, по http — нет', async () => {
    const https = await attempt('Passw0rd!', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
    expect(https.status).toBe(200);
    expect(https.headers.get('set-cookie')).toContain('Secure');

    const http = await attempt('Passw0rd!', { 'x-forwarded-for': '203.0.113.10' });
    expect(http.status).toBe(200);
    expect(http.headers.get('set-cookie')).not.toContain('Secure');
  });
});
