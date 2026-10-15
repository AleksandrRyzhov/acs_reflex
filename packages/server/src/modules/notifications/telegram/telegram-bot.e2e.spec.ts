import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, TelegramBotView } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { LicenseService } from '../../license/license.service';
import { TELEGRAM_API_BASE } from './telegram-client';

const TOKEN = fakeBotToken(800200300, 'k');
const TOKEN_SECRET = TOKEN.split(':')[1]!;
const SECOND_TOKEN = fakeBotToken(800200301, 'm');
// Пароль прокси — выдуманный, проверяется, что он нигде не всплывает.
const PROXY_URL = 'http://relay-user:Proxy-Pa55-Zx9@10.20.30.40:3128';
const PROXY_SECRETS = ['Proxy-Pa55-Zx9', 'relay-user', '10.20.30.40'];

/** Строка таблицы целиком, как текст: bytea — в hex, поэтому ищется и hex токена. */
async function botRowText(e2e: E2eApp): Promise<string> {
  const rows = await e2e.prisma.$queryRaw<{ row: string }[]>`SELECT t::text AS row FROM telegram_bot t`;
  return rows.map((r) => r.row).join('\n');
}

function hex(text: string): string {
  return Buffer.from(text, 'utf8').toString('hex');
}

describe('Telegram-бот: настройки (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeTelegram;

  beforeAll(async () => {
    fake = await startFakeTelegram();
    fake.registerBot(TOKEN, { username: 'reflex_object_bot' });
    fake.registerBot(SECOND_TOKEN, { username: 'reflex_second_bot' });
    e2e = await createE2eApp('telegram-bot', {
      override: (builder) => builder.overrideProvider(TELEGRAM_API_BASE).useValue(fake.baseUrl),
    });
  });

  afterAll(async () => {
    await e2e.close();
    await fake.stop();
  });

  it('права', async () => {
    const nobody = await e2e.operator([]);
    expect((await nobody.get('/telegram/bot')).status).toBe(403);

    const viewer = await e2e.operator(['notifications.view']);
    const view = await viewer.get<TelegramBotView>('/telegram/bot');
    expect(view.status).toBe(200);
    expect(view.body).toEqual({
      configured: false,
      enabled: false,
      botUsername: null,
      proxyConfigured: false,
      status: 'off',
      lastErrorCode: null,
      lastOkAt: null,
      delivery: { sent: 0, failed: 0, dropped: 0, queued: 0 },
    });
    expect((await viewer.put('/telegram/bot', { enabled: false })).status).toBe(403);
    expect((await viewer.post('/telegram/bot/check')).status).toBe(403);

    const manager = await e2e.operator(['notifications.manage']);
    expect((await manager.put('/telegram/bot', { enabled: false })).status).toBe(200);
    expect((await manager.post('/telegram/bot/check')).status).toBe(200);
    // Без токена бот не включается.
    const enabledWithoutToken = await manager.put<ErrorResponse>('/telegram/bot', { enabled: true });
    expect(enabledWithoutToken.status).toBe(400);
    expect(enabledWithoutToken.body.code).toBe('telegram.tokenRequired');
    expect(enabledWithoutToken.body.fieldErrors?.token).toBeString();
  });

  it('токен проверяется getMe и сохраняется зашифрованным (в БД нет токена открытым текстом — поиск подстроки по строке таблицы)', async () => {
    fake.calls.length = 0;
    const saved = await e2e.superadmin().put<TelegramBotView>('/telegram/bot', { token: TOKEN, enabled: true });
    expect(saved.status).toBe(200);
    expect(fake.calls).toEqual([{ method: 'getMe', token: TOKEN }]);
    expect(saved.body).toMatchObject({ configured: true, enabled: true, botUsername: 'reflex_object_bot', status: 'ok' });
    expect(saved.body.lastOkAt).toBeString();

    const row = await e2e.prisma.telegramBot.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.botId).toBe(800200300n);
    expect(row.tokenCipher).not.toBeNull();
    const text = await botRowText(e2e);
    expect(text).not.toContain(TOKEN_SECRET);
    expect(text).not.toContain(hex(TOKEN_SECRET));
  });

  it('отклонённый токен — 400 fieldErrors.token', async () => {
    const before = await botRowText(e2e);
    const rejected = await e2e
      .superadmin()
      .put<ErrorResponse>('/telegram/bot', { token: fakeBotToken(800200399, 'z'), enabled: true });
    expect(rejected.status).toBe(400);
    expect(rejected.body.code).toBe('telegram.tokenRejected');
    expect(rejected.body.fieldErrors?.token).toBeString();
    // Ничего не сохранено.
    expect(await botRowText(e2e)).toBe(before);

    const malformed = await e2e.superadmin().put<ErrorResponse>('/telegram/bot', { token: 'не токен', enabled: true });
    expect(malformed.status).toBe(400);
    expect(malformed.body.fieldErrors?.token).toBeString();
  });

  it('нет связи с Telegram при проверке токена — telegram.unreachable', async () => {
    fake.failNext('drop', 'getMe');
    const response = await e2e.superadmin().put<ErrorResponse>('/telegram/bot', { token: SECOND_TOKEN, enabled: true });
    expect(response.status).toBe(502);
    expect(response.body.code).toBe('telegram.unreachable');
    // Бот прежний.
    expect((await e2e.prisma.telegramBot.findUniqueOrThrow({ where: { id: 1 } })).botId).toBe(800200300n);
  });

  it('GET не отдаёт токен и прокси', async () => {
    const admin = e2e.superadmin();
    // Прокси без нового токена: getMe через него не вызывается.
    const saved = await admin.put<TelegramBotView>('/telegram/bot', { proxyUrl: PROXY_URL, enabled: true });
    expect(saved.status).toBe(200);
    expect(saved.body.proxyConfigured).toBe(true);

    const view = await admin.get<TelegramBotView>('/telegram/bot');
    const body = JSON.stringify(view.body);
    for (const secret of [TOKEN, TOKEN_SECRET, ...PROXY_SECRETS]) {
      expect(body).not.toContain(secret);
      expect(JSON.stringify(saved.body)).not.toContain(secret);
    }
    const text = await botRowText(e2e);
    for (const secret of PROXY_SECRETS) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(hex(secret));
    }

    // Прокси не передан — остаётся; null — убирается.
    expect((await admin.put<TelegramBotView>('/telegram/bot', { enabled: true })).body.proxyConfigured).toBe(true);
    expect((await admin.put<TelegramBotView>('/telegram/bot', { proxyUrl: null, enabled: true })).body.proxyConfigured).toBe(false);

    const wrongProxy = await admin.put<ErrorResponse>('/telegram/bot', { proxyUrl: 'socks5://10.0.0.1:1080', enabled: true });
    expect(wrongProxy.status).toBe(400);
    expect(wrongProxy.body.fieldErrors?.proxyUrl).toBeString();
  });

  it('проверка связи: ошибка Telegram — статус error с кодом, успех — снова ok', async () => {
    const admin = e2e.superadmin();
    fake.failNext({ code: 401 }, 'getMe');
    const failed = await admin.post<TelegramBotView>('/telegram/bot/check');
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ status: 'error', lastErrorCode: 401 });

    const ok = await admin.post<TelegramBotView>('/telegram/bot/check');
    expect(ok.body).toMatchObject({ status: 'ok', lastErrorCode: null, botUsername: 'reflex_object_bot' });
  });

  it('аудит без значений', async () => {
    const rows = await e2e.prisma.$queryRaw<{ row: string; summary: string }[]>`
      SELECT e::text AS row, e.summary FROM events e WHERE e.type = 'telegram.botSaved' ORDER BY e.id`;
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.map((r) => r.summary)).toContain(
      'Сохранены настройки Telegram-бота: бот включён, токен заменён, без прокси',
    );
    expect(rows.map((r) => r.summary)).toContain(
      'Сохранены настройки Telegram-бота: бот включён, токен прежний, через прокси',
    );
    const all = rows.map((r) => r.row).join('\n');
    for (const secret of [TOKEN_SECRET, '800200300', ...PROXY_SECRETS]) expect(all).not.toContain(secret);
  });

  it('ограниченный режим — 403 license.restricted', async () => {
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      const admin = e2e.superadmin();
      const save = await admin.put<ErrorResponse>('/telegram/bot', { enabled: false });
      expect(save.status).toBe(403);
      expect(save.body.code).toBe('license.restricted');
      const check = await admin.post<ErrorResponse>('/telegram/bot/check');
      expect(check.body.code).toBe('license.restricted');
      // Чтение открыто.
      expect((await admin.get('/telegram/bot')).status).toBe(200);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });
});
