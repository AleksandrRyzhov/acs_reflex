import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  formatDocumentNumber,
  type DeliveryLogResponse,
  type DeviceItem,
  type MailSettingsView,
  type NotificationRuleItem,
  type ReportDeliveryItem,
  type ReportPreset,
  type SaveDeviceConnectionDto,
  type SaveMailSettingsInput,
  type SaveNotificationRuleInput,
} from '@reflex/shared';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { parseRawMail, startFakeSmtp, type FakeSmtp, type ParsedMail } from '../../../testing/fake-smtp';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { VirtualClock } from '../../../testing/virtual-clock';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../../devices/connection/device-connection.constants';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../../devices/events/device-events';
import { PassagePhotoStorage } from '../../devices/events/passage-photo-storage';
import { ClockTrust, type ClockTrustState } from '../../devices/runtime/clock-trust';
import { DeviceSupervisor } from '../../devices/runtime/device-supervisor';
import { ReportDeliveryScheduler } from '../deliveries/report-delivery-scheduler';
import { NotificationOutbox } from '../delivery/notification-outbox';
import { OUTBOX_CLOCK } from '../delivery/outbox-clock';
import { NotificationRecipientDirectory } from '../delivery/notification-recipient-directory';
import { NotificationRouter } from '../router/notification-router';
import { DEFAULT_NOTIFICATION_ROUTER_SETTINGS, NOTIFICATION_ROUTER_SETTINGS } from '../router/router-settings';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';
import { MailDigest } from './mail-digest';

const MINUTE = 60_000;
const FROM = 'reflex@corp.example';
const TOKEN = fakeBotToken(800700900, 'm');
const CHAT_ID = 7301;

async function until(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function mailSettings(fake: FakeSmtp, overrides: Partial<SaveMailSettingsInput> = {}): SaveMailSettingsInput {
  return {
    host: '127.0.0.1',
    port: fake.port,
    security: 'none',
    allowSelfSigned: false,
    username: null,
    fromAddress: FROM,
    enabled: true,
    ...overrides,
  };
}

/**
 * Письма по правилам и рассылкам (шаг 170): фейковый терминал → приём →
 * маршрутизатор → сводка или очередь → транспорт почты → фейковый SMTP.
 * Сводка — тиком вручную.
 */
describe('Почта: письма и сводки (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSmtp;
  let telegram: FakeTelegram;
  let terminal: FakeIsapiDevice;
  let admin: E2eClient;
  let deviceId: string;
  let photoDir: string;
  let eventSeq = 0;
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  const mailsTo = (address: string): ParsedMail[] =>
    fake.messages.filter((message) => message.to.includes(address)).map((message) => parseRawMail(message.raw));

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  async function persona(lastName: string, firstName: string, gender: 'male' | 'female' = 'male') {
    const group = await e2e.prisma.accessGroup.findFirstOrThrow({ where: { name: 'Почта' } });
    const department = await e2e.prisma.department.findFirstOrThrow({ where: { name: 'Почта' } });
    return e2e.prisma.persona.create({
      data: {
        departmentId: department.id,
        lastName,
        firstName,
        gender,
        searchName: `${lastName} ${firstName}`.toLowerCase(),
        accessGroupId: group.id,
      },
    });
  }

  async function recipient(name: string, email: string): Promise<string> {
    const id = (await e2e.prisma.notificationRecipient.create({ data: { name, channel: 'email', status: 'active', email } })).id;
    // Мимо API — без аудита: кэш получателей очереди сбрасывается вручную.
    e2e.get(NotificationRecipientDirectory).forget();
    return id;
  }

  async function rule(input: Partial<SaveNotificationRuleInput> & Pick<SaveNotificationRuleInput, 'recipientIds'>) {
    const response = await admin.post<NotificationRuleItem>('/notification-rules', {
      name: `Правило ${Math.random().toString(36).slice(2, 8)}`,
      triggers: ['passage'],
      ...input,
    });
    expect(response.status).toBe(201);
    return response.body;
  }

  /** Проход сотрудника на терминале → строка журнала → маршрутизатор (пакет — сразу). */
  async function pass(terminalNo: number): Promise<void> {
    eventSeq += 1;
    terminal.addEvents({
      major: 5,
      minor: 0x4b,
      doorNo: 1,
      employeeNoString: String(terminalNo),
      cardNo: '0012345678',
      time: new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000 + eventSeq * 1000),
    });
    await e2e.get(DeviceEvents).fetchOnce(deviceId);
    await e2e.get(NotificationRouter).flush();
  }

  beforeAll(async () => {
    fake = await startFakeSmtp();
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_mail_bot' });
    terminal = startFakeIsapiDevice({ identity: { serialNumber: 'DS-MAIL-DELIVERY' } });
    terminal.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    const trust = { state: (): ClockTrustState => ({ trusted: true, source: 'forced', canConfirm: false }) };
    e2e = await createE2eApp('mail-delivery', {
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
          // Новое правило — сразу в индексе маршрутизатора.
          .overrideProvider(NOTIFICATION_ROUTER_SETTINGS)
          .useValue({ ...DEFAULT_NOTIFICATION_ROUTER_SETTINGS, indexReloadMs: 0 }),
    });
    admin = e2e.superadmin();
    photoDir = mkdtempSync(join(tmpdir(), 'reflex-mail-photo-'));

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: terminal.port,
      scheme: 'http',
      login: terminal.credentials.login,
      password: terminal.credentials.password,
    };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await tick();
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await tick();
    await e2e.prisma.accessGroup.create({ data: { name: 'Почта', slot: 79 } });
    await e2e.prisma.department.create({ data: { name: 'Почта', parentId: null, depth: 0 } });

    expect((await admin.put('/mail/settings', mailSettings(fake))).status).toBe(200);
    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
  });

  afterAll(async () => {
    await e2e?.close();
    await terminal?.stop();
    await telegram?.stop();
    await fake?.stop();
    rmSync(photoDir, { recursive: true, force: true });
  });

  it('правило immediate — письмо на каждое событие, тема с ФИО', async () => {
    const anna = await persona('Сидорова', 'Анна', 'female');
    const to = 'director@corp.example';
    await rule({ triggers: ['passage'], personaIds: [anna.id], emailMode: 'immediate', recipientIds: [await recipient('Директор', to)] });

    await pass(anna.terminalNo);
    await pass(anna.terminalNo);
    await until(() => mailsTo(to).length === 2);
    const [first] = mailsTo(to);
    expect(first!.subject).toBe('🔹 Сидорова Анна прошла');
    expect(first!.text).toContain('Проходная');
    expect(first!.html).toContain('Сидорова Анна прошла');
    // Номер карты не уходит никогда (ADR-0032, п. 4); подвал — автоматическое письмо.
    expect(first!.html).not.toContain('0012345678');
    expect(first!.text).toContain('Автоматическое письмо СКУД «Рефлекс»');
    expect(first!.headers.get('auto-submitted')).toBe('auto-generated');
    // Без внешних картинок и скриптов.
    expect(first!.html).not.toMatch(/<script|src="http/i);
  });

  it('digest 5 — одно письмо со всеми событиями через 5 мин', async () => {
    const ivan = await persona('Петров', 'Иван');
    const to = 'buh@corp.example';
    await rule({ personaIds: [ivan.id], emailMode: 'digest', emailDigestMinutes: 5, recipientIds: [await recipient('Бухгалтерия', to)] });

    for (let index = 0; index < 3; index += 1) await pass(ivan.terminalNo);
    const digest = e2e.get(MailDigest);
    expect(digest.pendingCount).toBe(1);
    // До срока — ни письма.
    await digest.tick(Date.now() + 4 * MINUTE);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mailsTo(to)).toHaveLength(0);

    await digest.tick(Date.now() + 5 * MINUTE + 1_000);
    await until(() => mailsTo(to).length === 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mailsTo(to)).toHaveLength(1);
    const [mail] = mailsTo(to);
    expect(mail!.subject).toMatch(/^Рефлекс: 3 события, \d\d:\d\d–\d\d:\d\d$/);
    expect(mail!.html!.match(/Петров Иван прошёл/g)).toHaveLength(3);
    expect(mail!.html).toContain('Направление');
    expect(mail!.text).toContain('Проходная');
    expect(digest.pendingCount).toBe(0);
  });

  it('пожар — сразу, даже при digest', async () => {
    const to = 'guard@corp.example';
    await rule({ triggers: ['emergency'], emailMode: 'digest', emailDigestMinutes: 60, recipientIds: [await recipient('Охрана', to)] });
    const actor = await e2e.prisma.user.findFirstOrThrow();
    // Блокировка — тот же триггер «все двери», но без эвакуационного списка.
    e2e.get(DomainEventsService).emit('doors.allCommanded', {
      command: 'holdClosed',
      actorUserId: actor.id,
      accepted: 1,
      failed: 0,
      at: new Date(),
    });
    await until(() => mailsTo(to).length === 1);
    expect(mailsTo(to)[0]!.subject).toContain('Все двери заблокированы');
    expect(e2e.get(MailDigest).pendingCount).toBe(0);
  });

  it('кадр вложением с cid при attachPhoto', async () => {
    const olga = await persona('Кузнецова', 'Ольга', 'female');
    const to = 'photo@corp.example';
    await rule({ personaIds: [olga.id], emailMode: 'immediate', attachPhoto: true, recipientIds: [await recipient('С кадром', to)] });
    const frame = join(photoDir, 'frame.jpg');
    await Bun.write(frame, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]));
    const photos = e2e.get(PassagePhotoStorage);
    const find = photos.find.bind(photos);
    photos.find = () => Promise.resolve(frame);
    try {
      await pass(olga.terminalNo);
      await until(() => mailsTo(to).length === 1);
    } finally {
      photos.find = find;
    }
    const [mail] = mailsTo(to);
    expect(mail!.html).toContain('src="cid:frame"');
    expect(mail!.attachments).toEqual([expect.objectContaining({ cid: 'frame', contentType: 'image/jpeg', size: 10 })]);
    expect(mail!.text).toContain('Кадр с камеры терминала — во вложении');
  });

  it('рассылка отчёта — PDF вложением, номер документа в теле', async () => {
    const to = 'reports@corp.example';
    const recipientId = await recipient('Отчёты', to);
    const owner = await e2e.operator(['reports.view', 'notifications.view', 'notifications.manage']);
    const preset = await owner.post<ReportPreset>('/report-presets', { name: 'Проходы вчера', reportType: 'passages', period: 'yesterday' });
    expect(preset.status).toBe(201);
    const delivery = await owner.post<ReportDeliveryItem>('/report-deliveries', {
      name: 'Проходы бухгалтерии',
      presetId: preset.body.id,
      frequency: 'daily',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      time: '09:30',
      format: 'both',
      recipientIds: [recipientId],
    });
    expect(delivery.status).toBe(201);
    expect((await owner.post(`/report-deliveries/${delivery.body.id}/run`)).status).toBe(202);
    await e2e.get(ReportDeliveryScheduler).whenIdle();
    await until(() => mailsTo(to).length === 1);

    const [mail] = mailsTo(to);
    const document = await e2e.prisma.reportDocument.findFirstOrThrow({ where: { source: 'schedule' }, orderBy: { generatedAt: 'desc' } });
    expect(mail!.subject).toMatch(/^Отчёт «.+» — \d\d\.\d\d\.\d{4}$/);
    const [pdf] = mail!.attachments;
    expect(pdf).toMatchObject({ contentType: 'application/pdf' });
    expect(pdf!.filename).toEndWith('.pdf');
    expect(pdf!.size).toBeGreaterThan(1000);
    const number = formatDocumentNumber(document.id);
    expect(mail!.text).toContain(`Проверить подлинность: ${number}`);
    expect(mail!.html).toContain(number);
  });

  it('ФИО с `<script>` экранировано в HTML', async () => {
    const evil = await persona('<script>alert(1)</script>', 'Пётр');
    const to = 'escape@corp.example';
    await rule({ personaIds: [evil.id], emailMode: 'immediate', recipientIds: [await recipient('Экранирование', to)] });
    await pass(evil.terminalNo);
    await until(() => mailsTo(to).length === 1);
    const [mail] = mailsTo(to);
    expect(mail!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Пётр');
    expect(mail!.html).not.toContain('<script>');
    // Простой текст — как есть: это не разметка.
    expect(mail!.text).toContain('<script>alert(1)</script> Пётр');
  });

  it('каждому получателю — своё письмо (в конверте один RCPT)', async () => {
    const lena = await persona('Смирнова', 'Елена', 'female');
    const first = 'one@corp.example';
    const second = 'two@corp.example';
    await rule({
      personaIds: [lena.id],
      emailMode: 'immediate',
      recipientIds: [await recipient('Первый', first), await recipient('Второй', second)],
    });
    await pass(lena.terminalNo);
    await until(() => mailsTo(first).length === 1 && mailsTo(second).length === 1);
    const envelopes = fake.messages.filter((message) => message.to.includes(first) || message.to.includes(second));
    expect(envelopes).toHaveLength(2);
    for (const envelope of envelopes) expect(envelope.to).toHaveLength(1);
    // Адреса не видны друг другу: ни в заголовках, ни в теле.
    expect(envelopes[0]!.raw).not.toContain(envelopes[1]!.to[0]!);
  });

  it('550 на RCPT — получатель blocked, аудит', async () => {
    const id = await recipient('Нет ящика', 'nobody@corp.example');
    fake.failNext('RCPT', 550);
    expect((await admin.post(`/notification-recipients/${id}/test`)).status).toBe(202);
    let status = 'active';
    for (let attempt = 0; attempt < 200 && status !== 'blocked'; attempt += 1) {
      status = (await e2e.prisma.notificationRecipient.findUniqueOrThrow({ where: { id } })).status;
      if (status !== 'blocked') await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(status).toBe('blocked');
    const [audit] = await e2e.prisma.$queryRaw<{ summary: string }[]>`
      SELECT summary FROM events WHERE type = 'notificationRecipient.lost' AND entity_id = ${id}`;
    expect(audit!.summary).toContain('такого адреса нет');
    const log = await admin.get<DeliveryLogResponse>('/notifications/log');
    expect(log.body.records.find((record) => record.recipientId === id)).toMatchObject({
      channel: 'email',
      outcome: 'failed',
      errorCode: '550',
    });
  });

  it('451 — повтор', async () => {
    const to = 'retry@corp.example';
    const id = await recipient('Повтор', to);
    fake.failNext('DATA', 451);
    expect((await admin.post(`/notification-recipients/${id}/test`)).status).toBe(202);
    await until(() => mailsTo(to).length === 1, 10_000);
    const log = await admin.get<DeliveryLogResponse>('/notifications/log');
    const records = log.body.records.filter((record) => record.recipientId === id).map((record) => [record.outcome, record.errorCode]);
    expect(records).toEqual([
      ['sent', null],
      ['retrying', '451'],
    ]);
    expect(mailsTo(to)[0]!.subject).toBe('🔔 Проверка связи с СКУД «Рефлекс»');
  });

  // Последним: после 535 канал почты на паузе 60 с.
  it('535 — канал на паузе, Telegram продолжает', async () => {
    const mailId = await recipient('Почта при 535', 'auth@corp.example');
    const chatId = (
      await e2e.prisma.notificationRecipient.create({
        data: { name: 'Telegram при 535', channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(CHAT_ID) },
      })
    ).id;
    e2e.get(NotificationRecipientDirectory).forget();
    fake.failNext('MAIL', 535);
    expect((await admin.post(`/notification-recipients/${mailId}/test`)).status).toBe(202);
    const log = async () => (await admin.get<DeliveryLogResponse>('/notifications/log')).body.records;
    let records = await log();
    for (let attempt = 0; attempt < 200 && !records.some((record) => record.recipientId === mailId); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      records = await log();
    }
    expect(records.find((record) => record.recipientId === mailId)).toMatchObject({ outcome: 'retrying', errorCode: '535' });

    // Почта на паузе — второе письмо ждёт, а Telegram уходит.
    const second = await recipient('Почта при 535 — 2', 'auth2@corp.example');
    expect((await admin.post(`/notification-recipients/${second}/test`)).status).toBe(202);
    expect((await admin.post(`/notification-recipients/${chatId}/test`)).status).toBe(202);
    await until(() => telegram.sent.some((sent) => sent.chatId === String(CHAT_ID)));
    expect(mailsTo('auth@corp.example')).toHaveLength(0);
    expect(mailsTo('auth2@corp.example')).toHaveLength(0);
    // Получатель не заблокирован: отказ входа — беда канала, не адреса.
    expect((await e2e.prisma.notificationRecipient.findUniqueOrThrow({ where: { id: mailId } })).status).toBe('active');

    const view = await admin.get<MailSettingsView>('/mail/settings');
    expect(view.body).toMatchObject({ status: 'error', lastErrorCode: 535 });
    const health = await admin.get<{ problems: string[] }>('/health');
    expect(JSON.stringify(health.body)).toContain('mail.authFailed');
  });
});

/** Досылка после обрыва связи с почтовым сервером (шаг 187) — на виртуальных часах: пауза канала не ждётся. */
describe('Почта: досылка после проверки связи (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSmtp;
  const clock = new VirtualClock(Date.now());

  beforeAll(async () => {
    fake = await startFakeSmtp();
    e2e = await createE2eApp('mail-delivery-probe', {
      override: (builder) => builder.overrideProvider(OUTBOX_CLOCK).useValue(clock),
    });
    e2e.get(NotificationOutbox).random = () => 0.5;
    expect((await e2e.superadmin().put('/mail/settings', mailSettings(fake))).status).toBe(200);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  it('почтовый сервер вернулся — письма ушли после проверки связи', async () => {
    const admin = e2e.superadmin();
    const ids: string[] = [];
    for (const index of [1, 2]) {
      const created = await e2e.prisma.notificationRecipient.create({
        data: { name: `Досылка ${index}`, channel: 'email', status: 'active', email: `probe${index}@corp.example` },
      });
      ids.push(created.id);
    }
    e2e.get(NotificationRecipientDirectory).forget();
    const outbox = e2e.get(NotificationOutbox);

    // Сервер оборвал соединение на приветствии — канал на паузе.
    fake.failNext('EHLO', 'drop');
    expect((await admin.post(`/notification-recipients/${ids[0]}/test`)).status).toBe(202);
    await until(() => outbox.isPaused('email'));
    expect((await admin.post(`/notification-recipients/${ids[1]}/test`)).status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fake.messages).toHaveLength(0);
    const ehloBefore = fake.commands.filter((command) => command === 'EHLO').length;

    // Пауза истекла: вход на SMTP без письма, затем оба письма.
    await clock.advance(MINUTE);
    await until(() => fake.messages.length === 2);
    expect(fake.commands.filter((command) => command === 'EHLO').length).toBeGreaterThan(ehloBefore);
    expect(fake.messages.map((message) => message.to[0]).sort()).toEqual(['probe1@corp.example', 'probe2@corp.example']);
    expect(outbox.isPaused('email')).toBe(false);
    const records = (await admin.get<DeliveryLogResponse>('/notifications/log')).body.records;
    expect(records.filter((record) => record.outcome === 'retrying')).toHaveLength(1);
    expect(records.filter((record) => record.outcome === 'sent')).toHaveLength(2);
  });
});

/** Лимит «писем в час» — на виртуальных часах очереди: час не ждётся. */
describe('Почта: лимит писем в час (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSmtp;
  const clock = new VirtualClock(Date.now());

  beforeAll(async () => {
    fake = await startFakeSmtp();
    e2e = await createE2eApp('mail-delivery-limit', {
      override: (builder) => builder.overrideProvider(OUTBOX_CLOCK).useValue(clock),
    });
    expect((await e2e.superadmin().put('/mail/settings', mailSettings(fake, { maxPerHour: 2 }))).status).toBe(200);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  it('лимит в час — лишние ждут', async () => {
    const admin = e2e.superadmin();
    const ids: string[] = [];
    for (const index of [1, 2, 3]) {
      const created = await e2e.prisma.notificationRecipient.create({
        data: { name: `Лимит ${index}`, channel: 'email', status: 'active', email: `limit${index}@corp.example` },
      });
      ids.push(created.id);
    }
    e2e.get(NotificationRecipientDirectory).forget();
    // Проверочное сообщение получателю (шаг 162) — для почты письмом.
    for (const id of ids) expect((await admin.post(`/notification-recipients/${id}/test`)).status).toBe(202);
    await until(() => fake.messages.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fake.messages).toHaveLength(2);
    const stats = (await admin.get<DeliveryLogResponse>('/notifications/log')).body.stats;
    expect(stats.channels.find((channel) => channel.channel === 'email')).toMatchObject({ sent: 2 });

    await clock.advance(60 * MINUTE);
    await until(() => fake.messages.length === 3);
    expect(fake.messages.map((message) => message.to[0]).sort()).toEqual([
      'limit1@corp.example',
      'limit2@corp.example',
      'limit3@corp.example',
    ]);
  });
});
