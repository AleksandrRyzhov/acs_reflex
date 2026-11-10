import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  DeliveryLogResponse,
  DeviceItem,
  ErrorResponse,
  IntercomNumberOption,
  IntercomNumberView,
  NotificationRuleItem,
  SaveMailSettingsInput,
  SaveNotificationRuleInput,
} from '@reflex/shared';
import type { IntercomCallStateChanged } from '../../../common/events/domain-events.map';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { setStorageSettings } from '../../../testing/storage-settings';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { parseRawMail, startFakeSmtp, type FakeSmtp, type ParsedMail } from '../../../testing/fake-smtp';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../../devices/connection/device-connection.constants';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../../devices/events/device-events';
import { ClockTrust, type ClockTrustState } from '../../devices/runtime/clock-trust';
import { DeviceSupervisor } from '../../devices/runtime/device-supervisor';
import { IntercomSnapshotStore } from '../../intercom/missed/intercom-snapshot-store';
import { NotificationRecipientDirectory } from '../delivery/notification-recipient-directory';
import { MailDigest } from '../mail/mail-digest';
import { INTERCOM_CALL_MEMORY_MS, IntercomNotifications } from './intercom-notifications';
import { NotificationRouter } from './notification-router';
import { DEFAULT_NOTIFICATION_ROUTER_SETTINGS, NOTIFICATION_ROUTER_SETTINGS } from './router-settings';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';

const MINUTE = 60_000;
const TOKEN = fakeBotToken(800900100, 'i');
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

async function until(condition: () => boolean, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Шаг 180: доменное событие вызова → правила → очередь → фейковые Telegram и
 * почта. Здесь событие подаётся напрямую; что его шлёт движок вызовов —
 * `intercom-call-states.e2e.spec.ts`.
 */
describe('Вызовы домофона в рассылках (e2e)', () => {
  let e2e: E2eApp;
  let telegram: FakeTelegram;
  let smtp: FakeSmtp;
  let terminal: FakeIsapiDevice;
  let admin: E2eClient;
  let deviceId: string;
  let otherDeviceId: string;
  let numberId: string;
  let otherNumberId: string;
  let addresseeId: string;
  let snapshotsDir: string;
  let chatSeq = 7500;
  let callSeq = 0;
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  const mailsTo = (address: string): ParsedMail[] =>
    smtp.messages.filter((message) => message.to.includes(address)).map((message) => parseRawMail(message.raw));
  const sentTo = (chatId: number) => telegram.sent.filter((message) => message.chatId === String(chatId));

  async function telegramRecipient(name: string): Promise<{ id: string; chatId: number }> {
    chatSeq += 1;
    const created = await e2e.prisma.notificationRecipient.create({
      data: { name, channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(chatSeq) },
    });
    e2e.get(NotificationRecipientDirectory).forget();
    return { id: created.id, chatId: chatSeq };
  }

  async function mailRecipient(name: string, email: string): Promise<string> {
    const created = await e2e.prisma.notificationRecipient.create({ data: { name, channel: 'email', status: 'active', email } });
    e2e.get(NotificationRecipientDirectory).forget();
    return created.id;
  }

  async function rule(input: Partial<SaveNotificationRuleInput> & Pick<SaveNotificationRuleInput, 'recipientIds'>) {
    const response = await admin.post<NotificationRuleItem>('/notification-rules', {
      name: `Вызовы ${Math.random().toString(36).slice(2, 8)}`,
      triggers: ['intercomCall'],
      ...input,
    });
    expect(response.status).toBe(201);
    return response.body;
  }

  /** Поля вызова; правило могло родиться только что — индекс читается до события. */
  function base(overrides: { device?: string; number?: string | null } = {}) {
    callSeq += 1;
    const number = overrides.number === undefined ? numberId : overrides.number;
    return {
      callId: `call-${callSeq}`,
      deviceId: overrides.device ?? deviceId,
      deviceName: 'Вход в цех',
      numberId: number,
      numberValue: number === null ? '' : '5',
      numberName: number === null ? '' : 'Начальник производства',
      at: new Date(),
    };
  }

  async function emit(event: IntercomCallStateChanged): Promise<void> {
    e2e.get(DomainEventsService).emit('intercom.callStateChanged', event);
    await e2e.get(IntercomNotifications).whenIdle();
  }

  function ringing(call: ReturnType<typeof base>, snapshot: Promise<Uint8Array | null> | null = null): IntercomCallStateChanged {
    return { ...call, state: 'ringing', snapshot };
  }

  function answered(call: ReturnType<typeof base>): IntercomCallStateChanged {
    return { ...call, state: 'answered', byName: 'Петров А. А.' };
  }

  function missed(
    call: ReturnType<typeof base>,
    extra: Partial<{ missedCallId: string; ringSeconds: number; hasSnapshot: boolean; occurredAt: Date }> = {},
  ): IntercomCallStateChanged {
    return {
      ...call,
      state: 'missed',
      missedCallId: '11111111-1111-4111-8111-111111111111',
      ringSeconds: 30,
      hasSnapshot: false,
      occurredAt: call.at,
      ...extra,
    };
  }

  beforeAll(async () => {
    snapshotsDir = mkdtempSync(join(tmpdir(), 'reflex-intercom-notify-'));
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_intercom_bot' });
    smtp = await startFakeSmtp();
    terminal = startFakeIsapiDevice({ identity: { serialNumber: 'DS-NOTIFY-CALLS' } });
    terminal.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    const trust = { state: (): ClockTrustState => ({ trusted: true, source: 'forced', canConfirm: false }) };
    e2e = await createE2eApp('intercom-notifications', {
      config: { intercomSnapshotsDir: snapshotsDir },
      override: (builder) =>
        builder
          .overrideProvider(TELEGRAM_API_BASE)
          .useValue(telegram.baseUrl)
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE })
          .overrideProvider(ClockTrust)
          .useValue(trust)
          // Новое правило — сразу в индексе; всплески и пакеты тесту не нужны.
          .overrideProvider(NOTIFICATION_ROUTER_SETTINGS)
          .useValue({ ...DEFAULT_NOTIFICATION_ROUTER_SETTINGS, indexReloadMs: 0 }),
    });
    await setStorageSettings(e2e, { intercomSnapshotsRetentionDays: 30 });
    admin = e2e.superadmin();

    const created = await admin.post<DeviceItem>('/devices', { name: 'Вход в цех' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = {
      host: '127.0.0.1',
      port: terminal.port,
      scheme: 'http' as const,
      login: terminal.credentials.login,
      password: terminal.credentials.password,
    };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    const tick = async () => {
      await e2e.get(DeviceSupervisor).runOnce();
      await e2e.get(DeviceConnections).whenIdle();
      await e2e.get(DeviceEvents).whenIdle();
    };
    await tick();
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await tick();

    otherDeviceId = (await admin.post<DeviceItem>('/devices', { name: 'Склад' })).body.id;
    addresseeId = (await e2e.prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } })).id;
    const number = async (value: string, name: string) =>
      (await admin.post<IntercomNumberView>('/intercom/numbers', { number: value, name, canOpenDoor: false, allTerminals: true, recipientIds: [addresseeId] })).body.id;
    numberId = await number('5', 'Начальник производства');
    otherNumberId = await number('6', 'Бухгалтерия');

    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    const mail: SaveMailSettingsInput = {
      host: '127.0.0.1',
      port: smtp.port,
      security: 'none',
      allowSelfSigned: false,
      username: null,
      fromAddress: 'reflex@corp.example',
      enabled: true,
    };
    expect((await admin.put('/mail/settings', mail)).status).toBe(200);
  });

  afterAll(async () => {
    await e2e?.close();
    await terminal?.stop();
    await telegram?.stop();
    await smtp?.stop();
    rmSync(snapshotsDir, { recursive: true, force: true });
  });

  it('ringing — сообщение alarm с именем терминала в Telegram и письмо сразу (даже при digest у правила)', async () => {
    const chat = await telegramRecipient('Охрана-1');
    const to = 'guard-ring@corp.example';
    const created = await rule({
      triggers: ['intercomCall'],
      deviceIds: [deviceId],
      emailMode: 'digest',
      emailDigestMinutes: 60,
      recipientIds: [chat.id, await mailRecipient('Охрана почта', to)],
    });
    expect(created.triggers).toEqual(['intercomCall']);

    await emit(ringing(base()));

    await until(() => sentTo(chat.chatId).length === 1 && mailsTo(to).length === 1);
    const [message] = sentTo(chat.chatId);
    expect(message!.method).toBe('sendMessage');
    expect(message!.text).toContain('🔔');
    expect(message!.text).toContain('Вызов на 5 «Начальник производства» с «Вход в цех»');
    expect(mailsTo(to)[0]!.subject).toBe('🔔 Вызов на 5 «Начальник производства» с «Вход в цех»');
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('с attachPhoto — фото в Telegram и вложение в письме', async () => {
    const chat = await telegramRecipient('Охрана-2');
    const to = 'guard-photo@corp.example';
    const created = await rule({ attachPhoto: true, emailMode: 'immediate', recipientIds: [chat.id, await mailRecipient('Почта кадр', to)] });

    await emit(ringing(base(), Promise.resolve(JPEG)));

    await until(() => sentTo(chat.chatId).length === 1 && mailsTo(to).length === 1);
    expect(sentTo(chat.chatId)[0]).toMatchObject({ method: 'sendPhoto', file: expect.objectContaining({ size: JPEG.length }) });
    expect(mailsTo(to)[0]!.attachments).toEqual([expect.objectContaining({ cid: 'frame', contentType: 'image/jpeg', size: JPEG.length })]);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('снимок не получен за 3 с — без кадра', async () => {
    const chat = await telegramRecipient('Охрана-3');
    const created = await rule({ attachPhoto: true, recipientIds: [chat.id] });

    // Движок отдаёт null, когда кадр не снялся за срок (шаг 217).
    await emit(ringing(base(), Promise.resolve(null)));

    await until(() => sentTo(chat.chatId).length === 1);
    expect(sentTo(chat.chatId)[0]!.method).toBe('sendMessage');
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('missed — сообщение с длительностью звонка; по почте — по режиму правила', async () => {
    const chat = await telegramRecipient('Охрана-4');
    const digestTo = 'guard-digest@corp.example';
    const instantTo = 'guard-instant@corp.example';
    const digestRule = await rule({
      triggers: ['intercomMissed'],
      emailMode: 'digest',
      emailDigestMinutes: 5,
      recipientIds: [await mailRecipient('Почта сводкой', digestTo)],
    });
    const instantRule = await rule({
      triggers: ['intercomMissed'],
      emailMode: 'immediate',
      recipientIds: [chat.id, await mailRecipient('Почта сразу', instantTo)],
    });

    await emit(missed(base()));

    await until(() => sentTo(chat.chatId).length === 1 && mailsTo(instantTo).length === 1);
    expect(sentTo(chat.chatId)[0]!.text).toContain('📵');
    expect(sentTo(chat.chatId)[0]!.text).toContain('Пропущенный вызов на 5');
    expect(sentTo(chat.chatId)[0]!.text).toContain('Звонил 30 с');
    expect(mailsTo(digestTo)).toEqual([]);

    await e2e.get(MailDigest).tick(Date.now() + 6 * MINUTE);
    await until(() => mailsTo(digestTo).length === 1);
    expect(mailsTo(digestTo)[0]!.subject).toContain('Рефлекс: 1');
    for (const { id } of [digestRule, instantRule]) await e2e.prisma.notificationRule.delete({ where: { id } });
  });

  it('missed с кадром — снимок читается из файла вызова', async () => {
    const chat = await telegramRecipient('Охрана-5');
    const created = await rule({ triggers: ['intercomMissed'], attachPhoto: true, recipientIds: [chat.id] });
    const call = base();
    const missedCallId = '22222222-2222-4222-8222-222222222222';
    expect(await e2e.get(IntercomSnapshotStore).save(missedCallId, call.at, JPEG)).toBe(true);

    await emit(missed(call, { missedCallId, hasSnapshot: true }));

    await until(() => sentTo(chat.chatId).length === 1);
    expect(sentTo(chat.chatId)[0]).toMatchObject({ method: 'sendPhoto', file: expect.objectContaining({ size: JPEG.length }) });
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('ноль секунд звонка — без строки «Звонил»', async () => {
    const chat = await telegramRecipient('Охрана-6');
    const created = await rule({ triggers: ['intercomMissed'], recipientIds: [chat.id] });

    await emit(missed(base(), { ringSeconds: 0 }));

    await until(() => sentTo(chat.chatId).length === 1);
    expect(sentTo(chat.chatId)[0]!.text).not.toContain('Звонил');
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('answered после отправленного вызова — «Ответил(а) …»; письмо тоже сразу', async () => {
    const chat = await telegramRecipient('Охрана-7');
    const to = 'guard-answer@corp.example';
    const created = await rule({ emailMode: 'digest', emailDigestMinutes: 60, recipientIds: [chat.id, await mailRecipient('Почта ответ', to)] });
    const call = base();

    await emit(ringing(call));
    await until(() => sentTo(chat.chatId).length === 1);
    await emit(answered(call));

    await until(() => sentTo(chat.chatId).length === 2 && mailsTo(to).length === 2);
    expect(sentTo(chat.chatId)[1]!.text).toContain('Ответил(а) Петров А. А.');
    expect(sentTo(chat.chatId)[1]!.text).toContain('Вызов на 5');
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('answered без отправленного вызова — тишина', async () => {
    const chat = await telegramRecipient('Охрана-8');
    const created = await rule({ recipientIds: [chat.id] });

    await emit(answered(base()));

    await Bun.sleep(150);
    expect(sentTo(chat.chatId)).toEqual([]);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('после срока запись о вызове удалена, «Ответил(а)» нет', async () => {
    const chat = await telegramRecipient('Охрана-9');
    const created = await rule({ recipientIds: [chat.id] });
    const call = base();

    await emit(ringing(call));
    await until(() => sentTo(chat.chatId).length === 1);
    await e2e.get(IntercomNotifications).tick(Date.now() + INTERCOM_CALL_MEMORY_MS + 1);
    await emit(answered(call));

    await Bun.sleep(150);
    expect(sentTo(chat.chatId)).toHaveLength(1);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('фильтр по двери', async () => {
    const chat = await telegramRecipient('Охрана-10');
    const created = await rule({ deviceIds: [otherDeviceId], recipientIds: [chat.id] });

    await emit(ringing(base({ device: deviceId })));
    await Bun.sleep(150);
    expect(sentTo(chat.chatId)).toEqual([]);

    await emit(ringing(base({ device: otherDeviceId })));
    await until(() => sentTo(chat.chatId).length === 1);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('вызов на номер вне фильтра номеров — тишина; без номера — тоже', async () => {
    const chat = await telegramRecipient('Охрана-11');
    const created = await rule({ numberIds: [otherNumberId], recipientIds: [chat.id] });
    expect(created.numbers).toEqual([{ id: otherNumberId, number: '6', name: 'Бухгалтерия' }]);

    await emit(ringing(base({ number: numberId })));
    await emit(ringing(base({ number: null })));
    await Bun.sleep(150);
    expect(sentTo(chat.chatId)).toEqual([]);

    await emit(ringing(base({ number: otherNumberId })));
    await until(() => sentTo(chat.chatId).length === 1);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('фильтр номеров не трогает другие триггеры правила', async () => {
    const chat = await telegramRecipient('Охрана-12');
    const created = await rule({ triggers: ['intercomCall', 'doorAlarm'], numberIds: [otherNumberId], recipientIds: [chat.id] });

    // Взлом двери: major 5, minor 0x1b (образец PREVIEW_CODES).
    terminal.addEvents({ major: 5, minor: 0x1b, doorNo: 1, time: new Date(Math.floor(Date.now() / 1000) * 1000 - 30_000) });
    await e2e.get(DeviceEvents).fetchOnce(deviceId);
    await e2e.get(NotificationRouter).flush();

    await until(() => sentTo(chat.chatId).length === 1);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });

  it('получатель в двух правилах — одно сообщение и «дубль» в журнале отправки', async () => {
    const chat = await telegramRecipient('Охрана-13');
    const first = await rule({ name: 'А-вызовы дубль', recipientIds: [chat.id] });
    const second = await rule({ name: 'Б-вызовы дубль', recipientIds: [chat.id] });

    await emit(ringing(base()));

    await until(() => sentTo(chat.chatId).length === 1);
    await Bun.sleep(150);
    expect(sentTo(chat.chatId)).toHaveLength(1);
    const log = await admin.get<DeliveryLogResponse>('/notifications/log');
    expect(log.status).toBe(200);
    const record = log.body.records.find((item) => item.recipientId === chat.id && item.errorCode === 'duplicate');
    expect(record?.source.label).toBe('Б-вызовы дубль');
    for (const { id } of [first, second]) await e2e.prisma.notificationRule.delete({ where: { id } });
  });

  it('триггер вне прав редактора (нет intercom.use) — 403 при сохранении правила', async () => {
    const editor = await e2e.operator(['notifications.manage']);
    const chat = await telegramRecipient('Охрана-14');

    const response = await editor.post<ErrorResponse>('/notification-rules', {
      name: 'Без права на домофон',
      triggers: ['intercomCall'],
      recipientIds: [chat.id],
    });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('notificationRule.triggerForbidden');
  });

  it('GET /intercom/numbers/options: с intercom.use — только поля списка, без него — 403', async () => {
    const withUse = await e2e.operator(['intercom.use']);
    const without = await e2e.operator(['notifications.manage']);

    const allowed = await withUse.get<IntercomNumberOption[]>('/intercom/numbers/options');
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual([
      { id: numberId, number: '5', name: 'Начальник производства' },
      { id: otherNumberId, number: '6', name: 'Бухгалтерия' },
    ]);
    expect((await without.get<ErrorResponse>('/intercom/numbers/options')).status).toBe(403);
  });

  it('удаление номера перечитывает индекс правил', async () => {
    const chat = await telegramRecipient('Охрана-15');
    const third = (
      await admin.post<IntercomNumberView>('/intercom/numbers', { number: '7', name: 'Склад', canOpenDoor: false, allTerminals: true, recipientIds: [addresseeId] })
    ).body.id;
    const created = await rule({ numberIds: [third], recipientIds: [chat.id] });
    await emit(ringing(base({ number: third })));
    await until(() => sentTo(chat.chatId).length === 1);

    expect((await admin.delete(`/intercom/numbers/${third}`)).status).toBe(204);

    const reread = await admin.get<NotificationRuleItem>(`/notification-rules/${created.id}`);
    expect(reread.body.numbers).toEqual([]);
    await e2e.prisma.notificationRule.delete({ where: { id: created.id } });
  });
});
