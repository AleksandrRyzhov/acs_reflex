import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeliveryChannelState, ErrorResponse, SaveMailSettingsInput } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeSmtp, type FakeSmtp } from '../../../testing/fake-smtp';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { VirtualClock } from '../../../testing/virtual-clock';
import { LicenseService } from '../../license/license.service';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';
import { TELEGRAM_PRIVATE_SPACING_MS } from '../telegram/telegram-transport';
import { NotificationRecipientDirectory } from './notification-recipient-directory';
import {
  CHANNEL_PAUSE_FIRST_MS,
  NotificationOutbox,
  RETRY_NOW_MIN_INTERVAL_MS,
  type OutgoingNotification,
} from './notification-outbox';
import { OUTBOX_CLOCK } from './outbox-clock';

const MINUTE = 60_000;
const TOKEN = fakeBotToken(800700911, 'c');
const FROM = 'reflex@corp.example';

async function until(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Состояние каналов и «Отправить сейчас» (шаг 188) — на виртуальных часах
 * очереди: пауза канала не ждётся, а «сразу» видно по тому, что часы стоят.
 * Тесты идут по порядку: канал, поставленный на паузу в одном, проверяется в следующем.
 */
describe('Рассылки: состояние каналов (e2e)', () => {
  let e2e: E2eApp;
  let telegram: FakeTelegram;
  let smtp: FakeSmtp;
  let admin: E2eClient;
  let outbox: NotificationOutbox;
  const clock = new VirtualClock(Date.now());

  const getMeCalls = (): number => telegram.calls.filter((call) => call.method === 'getMe').length;
  const iso = (ms: number): string => new Date(ms).toISOString();

  function mailSettings(overrides: Partial<SaveMailSettingsInput> = {}): SaveMailSettingsInput {
    return {
      host: '127.0.0.1',
      port: smtp.port,
      security: 'none',
      allowSelfSigned: false,
      username: null,
      fromAddress: FROM,
      enabled: true,
      ...overrides,
    };
  }

  async function chat(name: string, chatId: number): Promise<string> {
    const { id } = await e2e.prisma.notificationRecipient.create({
      data: { name, channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(chatId) },
    });
    // Мимо API — без аудита: кэш получателей очереди сбрасывается вручную.
    e2e.get(NotificationRecipientDirectory).forget();
    return id;
  }

  function message(recipientId: string, title: string, createdAt: Date): OutgoingNotification {
    return {
      recipientId,
      content: { icon: '🔔', title, lines: [], at: createdAt.toISOString(), late: false, priority: 'normal', trigger: null },
      source: { kind: 'test', label: 'Проверка' },
      createdAt,
    };
  }

  async function channel(name: DeliveryChannelState['channel']): Promise<DeliveryChannelState> {
    const response = await admin.get<DeliveryChannelState[]>('/notifications/channels');
    expect(response.status).toBe(200);
    return response.body.find((state) => state.channel === name)!;
  }

  beforeAll(async () => {
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_channels_bot' });
    smtp = await startFakeSmtp();
    e2e = await createE2eApp('notification-channels', {
      override: (builder) =>
        builder.overrideProvider(TELEGRAM_API_BASE).useValue(telegram.baseUrl).overrideProvider(OUTBOX_CLOCK).useValue(clock),
    });
    outbox = e2e.get(NotificationOutbox);
    outbox.random = () => 0.5;
    admin = e2e.superadmin();
    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    expect((await admin.put('/mail/settings', mailSettings())).status).toBe(200);
  });

  afterAll(async () => {
    await e2e?.close();
    await telegram?.stop();
    await smtp?.stop();
  });

  it('GET channels — очередь и самое старое сообщение', async () => {
    const first = await chat('Канал 1', 9101);
    const second = await chat('Канал 2', 9102);
    const oldest = new Date(clock.now() - 10 * MINUTE);
    // Связь оборвалась на первом сообщении — канал на паузе, второе ждёт.
    telegram.failNext('drop', 'sendMessage');
    const pausedAt = clock.now();
    outbox.enqueue(message(first, 'Первое', oldest));
    await until(() => outbox.isPaused('telegram'));
    outbox.enqueue(message(second, 'Второе', new Date(clock.now())));
    await until(() => outbox.channelStates().find((state) => state.channel === 'telegram')!.queued === 2);

    expect(await channel('telegram')).toEqual({
      channel: 'telegram',
      state: 'paused',
      since: iso(pausedAt),
      nextAttemptAt: iso(pausedAt + CHANNEL_PAUSE_FIRST_MS),
      lastErrorCode: 'network',
      queued: 2,
      oldestQueuedAt: oldest.toISOString(),
    });
    expect(await channel('email')).toEqual({
      channel: 'email',
      state: 'ok',
      since: null,
      nextAttemptAt: null,
      lastErrorCode: null,
      queued: 0,
      oldestQueuedAt: null,
    });
  });

  it('retry: проверка сразу и досылка очереди', async () => {
    // Канал Telegram на паузе с двумя сообщениями (предыдущий тест); часы не идут — пауза не истекла.
    const before = getMeCalls();
    const sentBefore = telegram.sent.length;
    const response = await admin.post<DeliveryChannelState>('/notifications/channels/telegram/retry');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ channel: 'telegram', state: 'ok', since: null, nextAttemptAt: null, lastErrorCode: null });
    expect(getMeCalls()).toBe(before + 1);

    // Первому чату — ещё темп после оборванной отправки, второму — сразу; паузу канала (60 с) никто не ждал.
    await until(() => telegram.sent.length === sentBefore + 1);
    await clock.advance(TELEGRAM_PRIVATE_SPACING_MS);
    await until(() => telegram.sent.length === sentBefore + 2);
    expect(telegram.sent.slice(sentBefore).map((sent) => sent.chatId).sort()).toEqual(['9101', '9102']);
    expect(await channel('telegram')).toMatchObject({ state: 'ok', queued: 0, oldestQueuedAt: null });
  });

  it('retry без связи — 200 и paused', async () => {
    // Почта на связи, но почтовый сервер оборвал соединение на приветствии.
    smtp.failNext('EHLO', 'drop');
    const now = clock.now();
    const response = await admin.post<DeliveryChannelState>('/notifications/channels/email/retry');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      channel: 'email',
      state: 'paused',
      since: iso(now),
      nextAttemptAt: iso(now + CHANNEL_PAUSE_FIRST_MS),
    });
    expect(response.body.lastErrorCode).not.toBeNull();
    expect(outbox.isPaused('email')).toBe(true);
  });

  it('retry выключенного канала — 409', async () => {
    expect((await admin.put('/mail/settings', mailSettings({ enabled: false }))).status).toBe(200);
    await clock.advance(RETRY_NOW_MIN_INTERVAL_MS);
    const commands = smtp.commands.length;

    const response = await admin.post<ErrorResponse>('/notifications/channels/email/retry');
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('notifications.channelOff');
    expect(response.body.params).toEqual({ channel: 'email' });
    // Выключенный канал не проверяется.
    expect(smtp.commands.length).toBe(commands);
    expect(await channel('email')).toMatchObject({ state: 'off', nextAttemptAt: null });
  });

  it('retry чаще раза в 5 с — без новой проверки', async () => {
    await clock.advance(RETRY_NOW_MIN_INTERVAL_MS);
    const before = getMeCalls();
    const first = await admin.post<DeliveryChannelState>('/notifications/channels/telegram/retry');
    const second = await admin.post<DeliveryChannelState>('/notifications/channels/telegram/retry');
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body).toMatchObject({ channel: 'telegram', state: 'ok' });
    expect(getMeCalls()).toBe(before + 1);

    // Прошло 5 с — снова проверка.
    await clock.advance(RETRY_NOW_MIN_INTERVAL_MS);
    expect((await admin.post('/notifications/channels/telegram/retry')).status).toBe(200);
    expect(getMeCalls()).toBe(before + 2);
  });

  it('retry без notifications.manage — 403', async () => {
    const viewer = await e2e.operator(['notifications.view']);
    expect((await viewer.get('/notifications/channels')).status).toBe(200);
    const before = getMeCalls();
    expect((await viewer.post('/notifications/channels/telegram/retry')).status).toBe(403);
    expect(getMeCalls()).toBe(before);
  });

  it('retry работает в ограниченном режиме лицензии', async () => {
    await clock.advance(RETRY_NOW_MIN_INTERVAL_MS);
    const license = e2e.get(LicenseService);
    const original = await e2e.prisma.license.findUniqueOrThrow({ where: { id: 1 } });
    await e2e.prisma.license.update({ where: { id: 1 }, data: { hwidCpuSerial: 'other', hwidMac: 'other', hwidSdCid: 'other' } });
    await license.refresh();
    try {
      expect(license.getState().restricted).toBe(true);
      const before = getMeCalls();
      const response = await admin.post<DeliveryChannelState>('/notifications/channels/telegram/retry');
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ channel: 'telegram', state: 'ok' });
      expect(getMeCalls()).toBe(before + 1);
    } finally {
      await e2e.prisma.license.update({
        where: { id: 1 },
        data: { hwidCpuSerial: original.hwidCpuSerial, hwidMac: original.hwidMac, hwidSdCid: original.hwidSdCid },
      });
      await license.refresh();
    }
  });
});
