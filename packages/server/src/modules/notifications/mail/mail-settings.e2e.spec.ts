import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, MailSettingsView, SaveMailSettingsInput } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';
import { parseRawMail, startFakeSmtp, type FakeSmtp } from '../../../testing/fake-smtp';
import { LicenseService } from '../../license/license.service';

const USER = 'reflex@corp.example';
// Пароль — выдуманный, проверяется, что он нигде не всплывает.
const PASSWORD = 'Smtp-Pa55-Qw7r';

/** Строка таблицы целиком, как текст: bytea — в hex, поэтому ищется и hex пароля. */
async function mailRowText(e2e: E2eApp): Promise<string> {
  const rows = await e2e.prisma.$queryRaw<{ row: string }[]>`SELECT t::text AS row FROM mail_settings t`;
  return rows.map((r) => r.row).join('\n');
}

function hex(text: string): string {
  return Buffer.from(text, 'utf8').toString('hex');
}

describe('Почта: настройки SMTP (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSmtp;

  function settings(overrides: Partial<SaveMailSettingsInput> = {}): SaveMailSettingsInput {
    return {
      host: '127.0.0.1',
      port: fake.port,
      security: 'none',
      allowSelfSigned: false,
      username: USER,
      fromAddress: USER,
      fromName: 'СКУД «Рефлекс» — Проходная',
      enabled: true,
      ...overrides,
    };
  }

  beforeAll(async () => {
    fake = await startFakeSmtp();
    fake.setCredentials(USER, PASSWORD);
    e2e = await createE2eApp('mail-settings');
  });

  afterAll(async () => {
    await e2e.close();
    await fake.stop();
  });

  it('права', async () => {
    const nobody = await e2e.operator([]);
    expect((await nobody.get('/mail/settings')).status).toBe(403);

    const viewer = await e2e.operator(['notifications.view']);
    const view = await viewer.get<MailSettingsView>('/mail/settings');
    expect(view.status).toBe(200);
    expect(view.body).toEqual({
      configured: false,
      enabled: false,
      host: null,
      port: 587,
      security: 'starttls',
      allowSelfSigned: false,
      username: null,
      passwordSet: false,
      fromAddress: null,
      fromName: 'СКУД «Рефлекс»',
      maxPerHour: 100,
      status: 'off',
      lastErrorCode: null,
      lastOkAt: null,
    });
    expect((await viewer.put('/mail/settings', settings({ enabled: false }))).status).toBe(403);
    expect((await viewer.post('/mail/settings/check')).status).toBe(403);
    expect((await viewer.post('/mail/settings/test', { to: 'a@corp.example' })).status).toBe(403);

    const manager = await e2e.operator(['notifications.manage']);
    // Выключенная почта сохраняется без входа на SMTP.
    fake.commands.length = 0;
    const off = await manager.put<MailSettingsView>('/mail/settings', settings({ enabled: false }));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ configured: true, enabled: false, status: 'off', passwordSet: false });
    expect(fake.commands).toEqual([]);
    expect((await manager.post('/mail/settings/check')).status).toBe(200);
    // Включить без пароля нельзя.
    const noPassword = await manager.put<ErrorResponse>('/mail/settings', settings());
    expect(noPassword.status).toBe(400);
    expect(noPassword.body.code).toBe('mail.passwordRequired');
    expect(noPassword.body.fieldErrors?.password).toBeString();
    // Почта выключена — проверочное не уходит.
    const notConfigured = await manager.post<ErrorResponse>('/mail/settings/test', { to: 'a@corp.example' });
    expect(notConfigured.status).toBe(409);
    expect(notConfigured.body.code).toBe('mail.notConfigured');
  });

  it('сохранение проверяет вход; неверный пароль — 400 fieldErrors.password', async () => {
    const admin = e2e.superadmin();
    const before = await mailRowText(e2e);
    const rejected = await admin.put<ErrorResponse>('/mail/settings', settings({ password: 'wrong-password' }));
    expect(rejected.status).toBe(400);
    expect(rejected.body.code).toBe('mail.authFailed');
    expect(rejected.body.fieldErrors?.password).toBeString();
    expect(await mailRowText(e2e)).toBe(before);

    fake.failNext('EHLO', 'drop');
    const unreachable = await admin.put<ErrorResponse>('/mail/settings', settings({ password: PASSWORD }));
    expect(unreachable.status).toBe(502);
    expect(unreachable.body.code).toBe('mail.unreachable');
    expect(unreachable.body.fieldErrors?.host).toBeString();
    expect(await mailRowText(e2e)).toBe(before);

    fake.commands.length = 0;
    const saved = await admin.put<MailSettingsView>('/mail/settings', settings({ password: PASSWORD }));
    expect(saved.status).toBe(200);
    expect(fake.commands).toContain('AUTH');
    expect(saved.body).toMatchObject({ configured: true, enabled: true, passwordSet: true, status: 'ok', username: USER });
    expect(saved.body.lastOkAt).toBeString();
  });

  it('пароль в БД только зашифрован (поиск подстроки)', async () => {
    const row = await e2e.prisma.mailSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.passwordCipher).not.toBeNull();
    const text = await mailRowText(e2e);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(hex(PASSWORD));
  });

  it('GET без пароля', async () => {
    const admin = e2e.superadmin();
    const view = await admin.get<MailSettingsView>('/mail/settings');
    expect(view.body.passwordSet).toBe(true);
    expect(JSON.stringify(view.body)).not.toContain(PASSWORD);
    expect(Object.keys(view.body)).not.toContain('password');

    // Пароль не передан — прежний: вход с ним же удаётся.
    const resaved = await admin.put<MailSettingsView>('/mail/settings', settings({ maxPerHour: 50 }));
    expect(resaved.status).toBe(200);
    expect(resaved.body).toMatchObject({ passwordSet: true, maxPerHour: 50, status: 'ok' });
    expect(JSON.stringify(resaved.body)).not.toContain(PASSWORD);

    // Проверка связи: отказ входа — статус error с кодом, успех — снова ok.
    fake.failNext('AUTH', 535);
    const failed = await admin.post<MailSettingsView>('/mail/settings/check');
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ status: 'error', lastErrorCode: 535 });
    const ok = await admin.post<MailSettingsView>('/mail/settings/check');
    expect(ok.body).toMatchObject({ status: 'ok', lastErrorCode: null });
  });

  it('security none на внешний адрес — 400', async () => {
    fake.commands.length = 0;
    const response = await e2e.superadmin().put<ErrorResponse>('/mail/settings', settings({ host: '8.8.8.8', port: 25 }));
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('mail.insecureNotAllowed');
    expect(response.body.fieldErrors?.security).toBeString();
    // До проверки входа: к внешнему серверу с паролем открытым текстом даже не подключались.
    expect(fake.commands).toEqual([]);
    expect((await e2e.prisma.mailSettings.findUniqueOrThrow({ where: { id: 1 } })).host).toBe('127.0.0.1');
  });

  it('проверочное письмо: тема по-русски читается, заголовки Auto-Submitted и From', async () => {
    fake.messages.length = 0;
    const response = await e2e.superadmin().post('/mail/settings/test', { to: 'guard@corp.example' });
    expect(response.status).toBe(202);
    expect(fake.messages).toHaveLength(1);
    const [message] = fake.messages;
    expect(message!.to).toEqual(['guard@corp.example']);
    expect(message!.from).toBe(USER);
    expect(message!.user).toBe(USER);

    const mail = parseRawMail(message!.raw);
    expect(mail.subject).toBe('Проверка почты СКУД «Рефлекс»');
    expect(mail.headers.get('auto-submitted')).toBe('auto-generated');
    expect(mail.headers.get('x-auto-response-suppress')).toBe('All');
    expect(mail.headers.get('message-id')).toMatch(/^<[0-9a-f-]+@corp\.example>$/);
    expect(mail.headers.get('date')).toBeString();
    const from = mail.headers.get('from')!;
    expect(from).toEndWith(`<${USER}>`);
    expect(parseRawMail(`Subject: ${from.slice(0, from.lastIndexOf('<')).trim()}\r\n\r\n`).subject.replace(/^"|"$/g, '')).toBe(
      'СКУД «Рефлекс» — Проходная',
    );
    expect(mail.text).toContain('Почта настроена');
    expect(mail.html).toContain('Почта настроена');
  });

  it('шестое проверочное за час — 429', async () => {
    const admin = e2e.superadmin();
    // Первое за час ушло в предыдущем тесте.
    for (let i = 2; i <= 5; i++) {
      expect((await admin.post('/mail/settings/test', { to: `guard${i}@corp.example` })).status).toBe(202);
    }
    const sixth = await admin.post<ErrorResponse>('/mail/settings/test', { to: 'guard6@corp.example' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.code).toBe('mail.testTooOften');
    expect(fake.messages.map((m) => m.to[0])).not.toContain('guard6@corp.example');
  });

  it('аудит без пароля', async () => {
    const rows = await e2e.prisma.$queryRaw<{ row: string; summary: string; type: string }[]>`
      SELECT e::text AS row, e.summary, e.type FROM events e WHERE e.type IN ('mail.settingsSaved', 'mail.testSent') ORDER BY e.id`;
    const summaries = rows.map((r) => r.summary);
    expect(summaries).toContain(
      `Сохранены настройки почты: почта включена, сервер 127.0.0.1:${fake.port}, отправитель ${USER}, пароль заменён`,
    );
    expect(summaries).toContain(
      `Сохранены настройки почты: почта включена, сервер 127.0.0.1:${fake.port}, отправитель ${USER}, пароль прежний`,
    );
    expect(summaries).toContain('Отправлено проверочное письмо на guard@corp.example');
    // Отклонённые сохранения (неверный пароль, нет связи, без шифрования наружу) не записаны.
    expect(rows.filter((r) => r.type === 'mail.settingsSaved')).toHaveLength(3);
    const all = rows.map((r) => r.row).join('\n');
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toContain('wrong-password');
  });

  it('ограниченный режим — 403', async () => {
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      const admin = e2e.superadmin();
      const save = await admin.put<ErrorResponse>('/mail/settings', settings({ enabled: false }));
      expect(save.status).toBe(403);
      expect(save.body.code).toBe('license.restricted');
      expect((await admin.post<ErrorResponse>('/mail/settings/check')).body.code).toBe('license.restricted');
      expect((await admin.post<ErrorResponse>('/mail/settings/test', { to: 'a@corp.example' })).body.code).toBe(
        'license.restricted',
      );
      // Чтение открыто.
      expect((await admin.get('/mail/settings')).status).toBe(200);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });
});
