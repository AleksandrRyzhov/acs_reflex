import { afterAll, afterEach, beforeAll, describe, expect, it, setSystemTime } from 'bun:test';
import type { ErrorResponse, NotificationRecipientItem, SaveMailSettingsInput } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import { parseRawMail, startFakeSmtp, type FakeSmtp } from '../../../testing/fake-smtp';
import { hashEmailCode } from './email-code';

const FROM = 'reflex@corp.example';

async function until(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Получатель-адрес почты (шаг 170, ADR-0034 п. 5): письмо с кодом на фейковом
 * SMTP, код — 6 цифр, в БД только хэш, 30 минут, 5 попыток.
 */
describe('Почта: получатели с кодом подтверждения (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSmtp;
  let admin: E2eClient;

  beforeAll(async () => {
    fake = await startFakeSmtp();
    e2e = await createE2eApp('mail-recipients');
    admin = e2e.superadmin();
  });

  afterEach(() => {
    setSystemTime();
  });

  afterAll(async () => {
    await e2e.close();
    await fake.stop();
  });

  async function enableMail(): Promise<void> {
    const settings: SaveMailSettingsInput = {
      host: '127.0.0.1',
      port: fake.port,
      security: 'none',
      allowSelfSigned: false,
      username: null,
      fromAddress: FROM,
      enabled: true,
    };
    expect((await admin.put('/mail/settings', settings)).status).toBe(200);
  }

  /** Письма на адрес, по порядку прихода. */
  function mailsTo(address: string) {
    return fake.messages.filter((message) => message.to.includes(address)).map((message) => parseRawMail(message.raw));
  }

  /** Ждёт `count`-е письмо на адрес и достаёт код из темы «Код подтверждения: 123 456». */
  async function codeFrom(address: string, count = 1): Promise<string> {
    await until(() => mailsTo(address).length >= count);
    const subject = mailsTo(address)[count - 1]!.subject;
    const match = /Код подтверждения: (\d{3}) (\d{3})/.exec(subject);
    expect(match).not.toBeNull();
    return `${match![1]}${match![2]}`;
  }

  async function create(name: string, email: string): Promise<NotificationRecipientItem> {
    const created = await admin.post<NotificationRecipientItem>('/notification-recipients/email', { name, email });
    expect(created.status).toBe(201);
    return created.body;
  }

  it('почта не настроена — mail.notConfigured; права', async () => {
    const notConfigured = await admin.post<ErrorResponse>('/notification-recipients/email', {
      name: 'Без почты',
      email: 'none@corp.example',
    });
    expect(notConfigured.status).toBe(409);
    expect(notConfigured.body.code).toBe('mail.notConfigured');

    const viewer = await e2e.operator(['notifications.view']);
    expect((await viewer.post('/notification-recipients/email', { name: 'X', email: 'x@corp.example' })).status).toBe(403);
    expect((await viewer.post(`/notification-recipients/${crypto.randomUUID()}/email-code`)).status).toBe(403);
    expect((await viewer.post(`/notification-recipients/${crypto.randomUUID()}/email-verify`, { code: '123456' })).status).toBe(403);
    expect((await viewer.put(`/notification-recipients/${crypto.randomUUID()}/email`, { email: 'x@corp.example' })).status).toBe(403);

    await enableMail();
  });

  it('создание → письмо с кодом, в БД только хэш', async () => {
    const recipient = await create('Бухгалтерия', 'buh@corp.example');
    expect(recipient).toMatchObject({
      name: 'Бухгалтерия',
      channel: 'email',
      status: 'pendingCode',
      email: 'buh@corp.example',
      codeAttemptsLeft: 5,
      telegramKind: null,
    });
    expect(Date.parse(recipient.codeExpiresAt!) - Date.now()).toBeGreaterThan(29 * 60_000);
    expect(JSON.stringify(recipient)).not.toMatch(/hash/i);

    const code = await codeFrom('buh@corp.example');
    expect(code).toMatch(/^\d{6}$/);
    const [envelope] = fake.messages.filter((message) => message.to.includes('buh@corp.example'));
    expect(envelope!.to).toEqual(['buh@corp.example']);
    const mail = mailsTo('buh@corp.example')[0]!;
    expect(mail.text).toContain('Администратор СКУД «Рефлекс» добавил этот адрес для рассылок');
    expect(mail.text).toContain('просто удалите его');
    expect(mail.html).toContain(`${code.slice(0, 3)} ${code.slice(3)}`);
    expect(mail.headers.get('auto-submitted')).toBe('auto-generated');

    // В БД — только SHA-256 от id:код; самого кода нет ни в строке, ни в журнале.
    const [row] = await e2e.prisma.$queryRaw<{ row: string; hash: string }[]>`
      SELECT t::text AS row, t.email_code_hash AS hash FROM notification_recipients t WHERE t.id = ${recipient.id}::uuid`;
    expect(row!.hash).toBe(hashEmailCode(recipient.id, code));
    expect(row!.row).not.toContain(code);
    const events = await e2e.prisma.$queryRaw<{ row: string; summary: string; type: string }[]>`
      SELECT e::text AS row, e.summary, e.type FROM events e WHERE e.type LIKE 'notificationRecipient.%' ORDER BY e.id`;
    expect(events.map((event) => event.type)).toEqual(['notificationRecipient.created', 'notificationRecipient.codeSent']);
    expect(events[1]!.summary).toContain('buh@corp.example');
    for (const event of events) expect(event.row).not.toContain(code);
    // В журнале отправки — заголовок без кода.
    const log = await admin.get<{ records: { title: string; channel: string; outcome: string }[] }>('/notifications/log');
    const record = log.body.records.find((item) => item.outcome === 'sent' && item.channel === 'email');
    expect(record?.title).toBe('Код подтверждения адреса');
  });

  it('верный код → active', async () => {
    const recipient = await create('Директор (почта)', 'director@corp.example');
    const code = await codeFrom('director@corp.example');
    const verified = await admin.post<NotificationRecipientItem>(`/notification-recipients/${recipient.id}/email-verify`, {
      code: `${code.slice(0, 3)} ${code.slice(3)}`,
    });
    expect(verified.status).toBe(200);
    expect(verified.body).toMatchObject({ status: 'active', codeExpiresAt: null, codeAttemptsLeft: null });
    expect(verified.body.confirmedAt).toBeString();
    const row = await e2e.prisma.notificationRecipient.findUniqueOrThrow({ where: { id: recipient.id } });
    expect(row.emailCodeHash).toBeNull();
    const [audit] = await e2e.prisma.$queryRaw<{ summary: string }[]>`
      SELECT summary FROM events WHERE type = 'notificationRecipient.confirmed' AND entity_id = ${recipient.id} ORDER BY id DESC LIMIT 1`;
    expect(audit!.summary).toContain('director@corp.example');

    // Повторный ввод — получатель уже не ждёт кода.
    const again = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('notificationRecipient.wrongState');
  });

  it('неверный — счётчик попыток; шестая попытка — codeExpired', async () => {
    const recipient = await create('Склад (почта)', 'store@corp.example');
    const code = await codeFrom('store@corp.example');
    const wrong = code === '000000' ? '000001' : '000000';
    for (const left of [4, 3, 2, 1]) {
      const response = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code: wrong });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('notificationRecipient.codeInvalid');
      expect(response.body.fieldErrors?.code).toContain(`осталось попыток: ${left}`);
    }
    // Пятая неверная исчерпывает попытки.
    const fifth = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code: wrong });
    expect(fifth.body.code).toBe('notificationRecipient.codeExpired');
    const row = await e2e.prisma.notificationRecipient.findUniqueOrThrow({ where: { id: recipient.id } });
    expect(row.emailCodeAttempts).toBe(5);
    // Шестая — даже с верным кодом.
    const sixth = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code });
    expect(sixth.status).toBe(400);
    expect(sixth.body.code).toBe('notificationRecipient.codeExpired');
    expect(sixth.body.fieldErrors?.code).toBeString();
  });

  it('истёкший — codeExpired', async () => {
    const recipient = await create('Охрана (почта)', 'guard@corp.example');
    const code = await codeFrom('guard@corp.example');
    await e2e.prisma.notificationRecipient.update({
      where: { id: recipient.id },
      data: { emailCodeExpiresAt: new Date(Date.now() - 1_000) },
    });
    const response = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('notificationRecipient.codeExpired');
  });

  it('новый код делает старый недействительным', async () => {
    const recipient = await create('Кадры (почта)', 'hr@corp.example');
    const first = await codeFrom('hr@corp.example');
    // Через минуту после первого письма новый код можно запросить.
    setSystemTime(new Date(Date.now() + 61_000));
    expect((await admin.post(`/notification-recipients/${recipient.id}/email-code`)).status).toBe(202);
    setSystemTime();
    const second = await codeFrom('hr@corp.example', 2);
    if (second !== first) {
      const old = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-verify`, { code: first });
      expect(old.body.code).toBe('notificationRecipient.codeInvalid');
    }
    const verified = await admin.post<NotificationRecipientItem>(`/notification-recipients/${recipient.id}/email-verify`, {
      code: second,
    });
    expect(verified.status).toBe(200);
    expect(verified.body.status).toBe('active');
  });

  it('повтор кода чаще раза в минуту — 429', async () => {
    const recipient = await create('Снабжение (почта)', 'supply@corp.example');
    const response = await admin.post<ErrorResponse>(`/notification-recipients/${recipient.id}/email-code`);
    expect(response.status).toBe(429);
    expect(response.body.code).toBe('notificationRecipient.codeTooOften');
    await codeFrom('supply@corp.example');
    expect(mailsTo('supply@corp.example')).toHaveLength(1);
  });

  it('смена адреса → pendingCode', async () => {
    const recipient = await create('Руководство (почта)', 'boss@corp.example');
    const code = await codeFrom('boss@corp.example');
    expect((await admin.post(`/notification-recipients/${recipient.id}/email-verify`, { code })).status).toBe(200);

    const changed = await admin.put<NotificationRecipientItem>(`/notification-recipients/${recipient.id}/email`, {
      email: 'chief@corp.example',
    });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ status: 'pendingCode', email: 'chief@corp.example', confirmedAt: null });
    const newCode = await codeFrom('chief@corp.example');
    const [audit] = await e2e.prisma.$queryRaw<{ summary: string; row: string }[]>`
      SELECT summary, e::text AS row FROM events e WHERE type = 'notificationRecipient.emailChanged' AND entity_id = ${recipient.id}`;
    expect(audit!.summary).toContain('chief@corp.example');
    expect(audit!.row).not.toContain(newCode);
    const verified = await admin.post<NotificationRecipientItem>(`/notification-recipients/${recipient.id}/email-verify`, {
      code: newCode,
    });
    expect(verified.body.status).toBe('active');
  });

  it('адрес занят — 409 (регистр не важен)', async () => {
    const owner = await create('Бухгалтерия-2', 'Ledger@Corp.example');
    const taken = await admin.post<ErrorResponse>('/notification-recipients/email', {
      name: 'Бухгалтерия-3',
      email: 'ledger@corp.EXAMPLE',
    });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('notificationRecipient.emailTaken');
    expect(taken.body.params).toMatchObject({ recipientId: owner.id, name: 'Бухгалтерия-2' });
    expect(taken.body.fieldErrors?.email).toBeString();

    const other = await create('Бухгалтерия-4', 'ledger4@corp.example');
    const change = await admin.put<ErrorResponse>(`/notification-recipients/${other.id}/email`, { email: 'LEDGER@corp.example' });
    expect(change.status).toBe(409);
    expect(change.body.code).toBe('notificationRecipient.emailTaken');

    // Гонка мимо проверки сервиса — тот же отказ даёт уникальный индекс lower(email).
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'Гонка', channel: 'email', status: 'active', email: 'LEDGER@CORP.EXAMPLE' },
      }),
    );
  });

  it('CHECK: email-получатель с chat_id — отказ БД', async () => {
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'С чатом', channel: 'email', status: 'active', email: 'chat@corp.example', chatId: 424242n },
      }),
    );
    // И Telegram-получатель с адресом почты.
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'С адресом', channel: 'telegram', status: 'unlinked', telegramKind: 'private', email: 'tg@corp.example' },
      }),
    );
    // pendingCode без хэша кода.
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'Без кода', channel: 'email', status: 'pendingCode', email: 'nocode@corp.example' },
      }),
    );
  });
});
