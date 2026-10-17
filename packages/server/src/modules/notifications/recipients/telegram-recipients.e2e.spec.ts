import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  NOTIFICATION_MESSAGES,
  type DeliveryLogResponse,
  type NotificationText,
  type TelegramBotView,
  type ErrorResponse,
  type NotificationRecipientItem,
  type TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { NotificationOutbox } from '../delivery/notification-outbox';
import { renderTelegram } from '../telegram/html';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';
import { TELEGRAM_POLL_DELAYS, TELEGRAM_POLLING_ENABLED, TelegramPoller } from '../telegram/telegram-poller';
import type { TelegramChat, TelegramUser } from '../telegram/telegram-types';

const TOKEN = fakeBotToken(800300100, 'r');
const SECOND_TOKEN = fakeBotToken(800300101, 's');
const BOT = 'reflex_object_bot';
const CODE_IN_URL = /^https:\/\/t\.me\/reflex_object_bot\?(start|startgroup)=([0-9A-HJKMNP-TV-Z]{20})$/;

const IVAN: TelegramUser = { id: 5001, is_bot: false, first_name: 'Иван', last_name: 'Петров', username: 'ivpetrov' };

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Ответ бота, как он уходит в Telegram: жирный заголовок и строки ниже. */
function reply(text: NotificationText): string {
  return renderTelegram({
    icon: '',
    title: text.title,
    lines: text.lines ?? [],
    at: '',
    late: false,
    priority: 'normal',
    trigger: null,
  }).html;
}

function privateChat(user: TelegramUser): TelegramChat {
  return { id: user.id, type: 'private', first_name: user.first_name, ...(user.username ? { username: user.username } : {}) };
}

function codeOf(url: string): string {
  const match = CODE_IN_URL.exec(url);
  if (!match) throw new Error(`unexpected link ${url}`);
  return match[2]!;
}

describe('Получатели Telegram (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeTelegram;
  let admin: E2eClient;
  /** Чаты-«маяки» для flush: у каждого свой счётчик ответов. */
  let beaconChatId = 900_000;

  /** Сообщение в чат от пользователя. */
  function say(chat: TelegramChat, text: string, from: TelegramUser = IVAN): void {
    fake.pushUpdate({ message: { message_id: 1, date: Math.floor(Date.now() / 1000), chat, from, text } });
  }

  function repliesTo(chatId: number): string[] {
    return fake.sent.filter((sent) => sent.chatId === String(chatId)).map((sent) => sent.text);
  }

  /** Обновления обрабатываются по порядку: ответ «маяку» значит, что всё до него обработано. */
  async function flush(): Promise<void> {
    const beacon: TelegramUser = { id: ++beaconChatId, is_bot: false, first_name: 'Маяк' };
    say(privateChat(beacon), '/help', beacon);
    await until(() => repliesTo(beacon.id).length > 0);
  }

  async function createRecipient(name: string, kind: 'private' | 'group' = 'private'): Promise<TelegramRecipientLinkResponse> {
    const created = await admin.post<TelegramRecipientLinkResponse>('/notification-recipients/telegram', { name, kind });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function recipient(id: string): Promise<NotificationRecipientItem> {
    const list = await admin.get<NotificationRecipientItem[]>('/notification-recipients');
    return list.body.find((item) => item.id === id)!;
  }

  /** Получатель, чей чат прислал код и ждёт подтверждения. */
  async function linkedRecipient(name: string, user: TelegramUser): Promise<string> {
    const { recipient: created, link } = await createRecipient(name);
    say(privateChat(user), `/start ${codeOf(link.url)}`, user);
    await until(async () => (await recipient(created.id)).status === 'pendingConfirm');
    return created.id;
  }

  async function activeRecipient(name: string, user: TelegramUser): Promise<string> {
    const id = await linkedRecipient(name, user);
    expect((await admin.post(`/notification-recipients/${id}/telegram-confirm`)).status).toBe(200);
    return id;
  }

  async function row(id: string) {
    return e2e.prisma.notificationRecipient.findUniqueOrThrow({ where: { id } });
  }

  beforeAll(async () => {
    fake = await startFakeTelegram();
    fake.registerBot(TOKEN, { username: BOT });
    fake.registerBot(SECOND_TOKEN, { username: 'reflex_second_bot' });
    e2e = await createE2eApp('telegram-recipients', {
      override: (builder) =>
        builder
          .overrideProvider(TELEGRAM_API_BASE)
          .useValue(fake.baseUrl)
          .overrideProvider(TELEGRAM_POLLING_ENABLED)
          .useValue(true)
          .overrideProvider(TELEGRAM_POLL_DELAYS)
          .useValue({ initialMs: 50, maxMs: 200, conflictMs: 200 }),
    });
    admin = e2e.superadmin();
  });

  afterAll(async () => {
    await e2e.close();
    await fake.stop();
  });

  it('без бота — telegram.botNotConfigured, получатель не создаётся', async () => {
    const response = await admin.post<ErrorResponse>('/notification-recipients/telegram', { name: 'Рано', kind: 'private' });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('telegram.botNotConfigured');
    expect(await e2e.prisma.notificationRecipient.count()).toBe(0);

    // Бот подключён — опрос запускается сохранением настроек.
    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    await until(() => e2e.get(TelegramPoller).running && fake.calls.some((call) => call.method === 'getUpdates'));
  });

  it('создание даёт ссылку с кодом, в БД только хэш', async () => {
    const before = Date.now();
    const { recipient: created, link } = await createRecipient('Директор');
    const code = codeOf(link.url);
    expect(link.url).toStartWith(`https://t.me/${BOT}?start=`);
    expect(created).toMatchObject({ name: 'Директор', channel: 'telegram', status: 'pendingLink', telegramKind: 'private' });
    expect(created.codeExpiresAt).toBe(link.expiresAt);
    const ttl = Date.parse(link.expiresAt) - before;
    expect(ttl).toBeGreaterThan(14 * 60_000);
    expect(ttl).toBeLessThanOrEqual(15 * 60_000 + 1_000);

    const stored = await row(created.id);
    expect(stored.linkCodeHash).toBe(createHash('sha256').update(code).digest('hex'));
    const [text] = await e2e.prisma.$queryRaw<{ row: string }[]>`
      SELECT r::text AS row FROM notification_recipients r WHERE r.id = ${created.id}::uuid`;
    expect(text!.row).not.toContain(code);

    const group = await createRecipient('Охрана — группа', 'group');
    expect(group.link.url).toStartWith(`https://t.me/${BOT}?startgroup=`);
  });

  it('/start с кодом → pendingConfirm с @username, аудит linked', async () => {
    const { recipient: created, link } = await createRecipient('Начальник смены');
    say(privateChat(IVAN), `/start ${codeOf(link.url)}`);
    await until(async () => (await recipient(created.id)).status === 'pendingConfirm');

    const item = await recipient(created.id);
    expect(item).toMatchObject({ telegramTitle: 'Иван Петров', telegramUsername: 'ivpetrov', telegramKind: 'private', codeExpiresAt: null });
    expect(item.linkedAt).toBeString();
    const stored = await row(created.id);
    expect(stored.chatId).toBe(BigInt(IVAN.id));
    expect(stored.linkCodeHash).toBeNull();
    await until(() => repliesTo(IVAN.id).includes(reply(NOTIFICATION_MESSAGES.bot.linkRequested)));

    const events = await e2e.prisma.event.findMany({ where: { type: 'notificationRecipient.linked', entityId: created.id } });
    expect(events).toHaveLength(1);
    expect(events[0]!.actorUserId).toBeNull();
    expect(events[0]!.summary).toBe('Получатель «Начальник смены»: чат Telegram «Иван Петров» (@ivpetrov) ждёт подтверждения');

    // Код одноразовый: повтор того же /start — как неверный код.
    const other: TelegramUser = { id: 5002, is_bot: false, first_name: 'Чужой' };
    say(privateChat(other), `/start ${codeOf(link.url)}`, other);
    await until(() => repliesTo(other.id).includes(reply(NOTIFICATION_MESSAGES.bot.linkInvalid)));
    expect((await row(created.id)).chatId).toBe(BigInt(IVAN.id));
  });

  it('истёкший код — ответ про устаревшую ссылку, статус не меняется', async () => {
    const { recipient: created, link } = await createRecipient('Бухгалтер');
    await e2e.prisma.notificationRecipient.update({
      where: { id: created.id },
      data: { linkCodeExpiresAt: new Date(Date.now() - 1_000) },
    });
    const user: TelegramUser = { id: 5003, is_bot: false, first_name: 'Анна', username: 'anna' };
    say(privateChat(user), `/start ${codeOf(link.url)}`, user);
    await until(() => repliesTo(user.id).includes(reply(NOTIFICATION_MESSAGES.bot.linkInvalid)));
    const stored = await row(created.id);
    expect(stored.status).toBe('pendingLink');
    expect(stored.chatId).toBeNull();
  });

  it('шестой неверный код за час — без ответа', async () => {
    const user: TelegramUser = { id: 5004, is_bot: false, first_name: 'Подбор' };
    for (let i = 0; i < 6; i++) say(privateChat(user), `/start WRONGCODE${i}`, user);
    await flush();
    // Ответы одному чату идут с темпом очереди доставки — раз в 1,1 с (шаг 162).
    await until(() => repliesTo(user.id).length >= 5, 10_000);
    expect(repliesTo(user.id)).toEqual(Array(5).fill(reply(NOTIFICATION_MESSAGES.bot.linkInvalid)));
  });

  it('подтверждение → active и сообщение в чат; подтвердить active — 409', async () => {
    const user: TelegramUser = { id: 5005, is_bot: false, first_name: 'Олег', username: 'oleg' };
    const id = await linkedRecipient('Главный инженер', user);
    const confirmed = await admin.post<NotificationRecipientItem>(`/notification-recipients/${id}/telegram-confirm`);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('active');
    expect(confirmed.body.confirmedAt).toBeString();
    // Ответ уходит через очередь доставки после коммита (шаг 162).
    await until(() => repliesTo(user.id).includes(reply(NOTIFICATION_MESSAGES.bot.confirmed)));

    const again = await admin.post<ErrorResponse>(`/notification-recipients/${id}/telegram-confirm`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('notificationRecipient.wrongState');
    expect(await e2e.prisma.event.count({ where: { type: 'notificationRecipient.confirmed', entityId: id } })).toBe(1);
  });

  it('отклонение → unlinked', async () => {
    const user: TelegramUser = { id: 5006, is_bot: false, first_name: 'Незнакомец', username: 'stranger' };
    const id = await linkedRecipient('Охранник', user);
    const rejected = await admin.post<NotificationRecipientItem>(`/notification-recipients/${id}/telegram-reject`);
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'unlinked', telegramTitle: null, telegramUsername: null, linkedAt: null });
    expect((await row(id)).chatId).toBeNull();
    // Ответ уходит через очередь доставки после коммита (шаг 162).
    await until(() => repliesTo(user.id).includes(reply(NOTIFICATION_MESSAGES.bot.rejected)));
    expect(await e2e.prisma.event.count({ where: { type: 'notificationRecipient.rejected', entityId: id } })).toBe(1);
  });

  it('проверка связи — 202, сообщение в чат, запись в журнале отправки', async () => {
    const user: TelegramUser = { id: 5090, is_bot: false, first_name: 'Дежурный' };
    const id = await activeRecipient('Дежурный', user);
    const viewer = await e2e.operator(['notifications.view']);
    expect((await viewer.post(`/notification-recipients/${id}/test`)).status).toBe(403);
    expect((await admin.post('/notification-recipients/00000000-0000-4000-8000-000000000000/test')).status).toBe(404);
    expect((await admin.post(`/notification-recipients/${id}/test`)).status).toBe(202);
    await until(() => repliesTo(user.id).some((text) => text.includes(NOTIFICATION_MESSAGES.test.title)));

    expect((await (await e2e.operator([])).get('/notifications/log')).status).toBe(403);
    const log = await viewer.get<DeliveryLogResponse>('/notifications/log');
    expect(log.status).toBe(200);
    const test = log.body.records.find((record) => record.source.kind === 'test' && record.recipientId === id);
    expect(test).toMatchObject({
      recipientName: 'Дежурный',
      channel: 'telegram',
      outcome: 'sent',
      errorCode: null,
      title: NOTIFICATION_MESSAGES.test.title,
    });
    // Ответ бота «Чат подключён» — тоже через очередь, источник «система».
    expect(log.body.records.some((record) => record.source.kind === 'system' && record.recipientId === id)).toBe(true);
    // Ни id чата, ни текста сообщения целиком.
    expect(JSON.stringify(log.body)).not.toContain(String(user.id));
    const telegram = log.body.stats.channels.find((channel) => channel.channel === 'telegram')!;
    expect(telegram.sent).toBeGreaterThan(0);
    const bot = await viewer.get<TelegramBotView>('/telegram/bot');
    expect(bot.body.delivery.sent).toBe(telegram.sent);
  });

  it('/start@бот в группе → вид group', async () => {
    // Создан как личный — вид берётся из чата, приславшего код.
    const { recipient: created, link } = await createRecipient('Охрана', 'private');
    const group: TelegramChat = { id: -4001, type: 'group', title: 'Охрана объекта' };
    say(group, `/start@other_bot ${codeOf(link.url)}`);
    say(group, `/start@${BOT} ${codeOf(link.url)}`);
    await until(async () => (await recipient(created.id)).status === 'pendingConfirm');
    const item = await recipient(created.id);
    expect(item).toMatchObject({ telegramKind: 'group', telegramTitle: 'Охрана объекта', telegramUsername: 'ivpetrov' });
    // Команда другому боту не получила ответа.
    await until(() => repliesTo(group.id).length > 0);
    expect(repliesTo(group.id)).toEqual([reply(NOTIFICATION_MESSAGES.bot.linkRequested)]);
  });

  it('чат уже у другого получателя — не перепривязывается', async () => {
    const user: TelegramUser = { id: 5007, is_bot: false, first_name: 'Мария', username: 'maria' };
    const first = await activeRecipient('Мария — личный', user);
    const { recipient: second, link } = await createRecipient('Мария — второй');
    say(privateChat(user), `/start ${codeOf(link.url)}`, user);
    await until(() => repliesTo(user.id).includes(reply(NOTIFICATION_MESSAGES.bot.alreadyLinked)));
    expect((await row(second.id)).status).toBe('pendingLink');
    expect((await row(first)).status).toBe('active');
  });

  it('исключение из группы → left; блокировка → blocked', async () => {
    const { recipient: created, link } = await createRecipient('Диспетчерская', 'group');
    const group: TelegramChat = { id: -4002, type: 'supergroup', title: 'Диспетчерская' };
    say(group, `/start@${BOT} ${codeOf(link.url)}`);
    await until(async () => (await recipient(created.id)).status === 'pendingConfirm');
    await admin.post(`/notification-recipients/${created.id}/telegram-confirm`);

    const botUser: TelegramUser = { id: 800300100, is_bot: true, first_name: 'Рефлекс', username: BOT };
    const member = (status: 'member' | 'left' | 'kicked') => ({ status, user: botUser });
    fake.pushUpdate({
      my_chat_member: { chat: group, from: IVAN, date: 0, old_chat_member: member('member'), new_chat_member: member('kicked') },
    });
    await until(async () => (await row(created.id)).status === 'left');

    const user: TelegramUser = { id: 5008, is_bot: false, first_name: 'Пётр' };
    const personal = await activeRecipient('Пётр', user);
    fake.pushUpdate({
      my_chat_member: {
        chat: privateChat(user),
        from: user,
        date: 0,
        old_chat_member: member('member'),
        new_chat_member: member('kicked'),
      },
    });
    await until(async () => (await row(personal)).status === 'blocked');

    const lost = await e2e.prisma.event.findMany({
      where: { type: 'notificationRecipient.lost', entityId: { in: [created.id, personal] } },
      orderBy: { id: 'asc' },
    });
    expect(lost.map((event) => [event.actorUserId, event.summary])).toEqual([
      [null, 'Получатель «Диспетчерская» больше не получает рассылку: бота исключили из группы'],
      [null, 'Получатель «Пётр» больше не получает рассылку: пользователь заблокировал бота'],
    ]);
  });

  it('migrate_to_chat_id меняет chat_id', async () => {
    const { recipient: created, link } = await createRecipient('Склад', 'group');
    const group: TelegramChat = { id: -4003, type: 'group', title: 'Склад' };
    say(group, `/start@${BOT} ${codeOf(link.url)}`);
    await until(async () => (await recipient(created.id)).status === 'pendingConfirm');

    fake.pushUpdate({
      message: { message_id: 2, date: 0, chat: group, from: IVAN, migrate_to_chat_id: -1004003 },
    });
    await until(async () => (await row(created.id)).chatId === -1004003n);
  });

  it('/stop → left', async () => {
    const user: TelegramUser = { id: 5009, is_bot: false, first_name: 'Сергей' };
    const id = await activeRecipient('Сергей', user);
    say(privateChat(user), '/stop', user);
    await until(async () => (await row(id)).status === 'left');
    await until(() => repliesTo(user.id).includes(reply(NOTIFICATION_MESSAGES.bot.stopped)));
    expect(await e2e.prisma.event.count({ where: { type: 'notificationRecipient.lost', entityId: id } })).toBe(1);
  });

  it('ответ API не содержит кода (кроме создания), хэша и chat_id', async () => {
    const user: TelegramUser = { id: 5010, is_bot: false, first_name: 'Ольга', username: 'olga' };
    const id = await activeRecipient('Ольга', user);
    const stored = await row(id);

    const reissued = await admin.post<TelegramRecipientLinkResponse>(`/notification-recipients/${id}/telegram-link`);
    expect(reissued.status).toBe(200);
    const code = codeOf(reissued.body.link.url);
    // У активного — сначала отвязка.
    expect(reissued.body.recipient).toMatchObject({ status: 'pendingLink', telegramUsername: null });
    expect((await row(id)).chatId).toBeNull();
    expect(JSON.stringify(reissued.body.recipient)).not.toContain(code);
    const hash = (await row(id)).linkCodeHash!;

    const list = JSON.stringify((await admin.get('/notification-recipients')).body);
    const updated = JSON.stringify((await admin.put(`/notification-recipients/${id}`, { name: 'Ольга Н.' })).body);
    for (const body of [list, updated, JSON.stringify(reissued.body.recipient)]) {
      expect(body).not.toContain(code);
      expect(body).not.toContain(hash);
      expect(body).not.toContain(String(stored.chatId));
      expect(body).not.toContain('chatId');
      expect(body).not.toContain('linkCodeHash');
    }
  });

  it('ошибка сети в опросе — пауза и продолжение', async () => {
    const pollsBefore = fake.calls.filter((call) => call.method === 'getUpdates').length;
    fake.failNext('drop', 'getUpdates');
    // Ждущий getUpdates возвращает этот маяк; следующий запрос обрывается.
    await flush();
    await until(() => fake.pendingFaults === 0);
    // Опрос продолжился после паузы: оборванный запрос и хотя бы один после него.
    await flush();
    expect(fake.calls.filter((call) => call.method === 'getUpdates').length).toBeGreaterThanOrEqual(pollsBefore + 2);
  });

  it('удачный опрос снимает паузу канала Telegram', async () => {
    const user: TelegramUser = { id: 5077, is_bot: false, first_name: 'Ольга' };
    const id = await activeRecipient('Пауза канала', user);
    const outbox = e2e.get(NotificationOutbox);
    outbox.random = () => 0.5;

    // 502 на отправку — канал на паузе 1 мин: проверочное сообщение ждёт.
    fake.failNext({ code: 502 }, 'sendMessage');
    const tests = (): string[] => repliesTo(user.id).filter((text) => text.includes(NOTIFICATION_MESSAGES.test.title));
    const sentBefore = tests().length;
    expect((await admin.post(`/notification-recipients/${id}/test`)).status).toBe(202);
    await until(() => outbox.isPaused('telegram'));
    expect(tests()).toHaveLength(sentBefore);

    // Ответ getUpdates — связь есть: сообщение уходит задолго до конца паузы.
    const start = Date.now();
    say(privateChat(user), 'привет', user);
    await until(() => tests().length > sentBefore);
    expect(Date.now() - start).toBeLessThan(10_000);
    expect(outbox.isPaused('telegram')).toBe(false);
    const log = await admin.get<DeliveryLogResponse>('/notifications/log');
    expect(log.body.records.filter((record) => record.recipientId === id).map((record) => [record.outcome, record.errorCode])).toContainEqual([
      'retrying',
      '502',
    ]);
  });

  it('смена бота → все получатели Telegram unlinked', async () => {
    const withChat = await e2e.prisma.notificationRecipient.count({ where: { chatId: { not: null } } });
    expect(withChat).toBeGreaterThan(0);
    const pending = await e2e.prisma.notificationRecipient.count({ where: { status: 'pendingLink' } });

    expect((await admin.put('/telegram/bot', { token: SECOND_TOKEN, enabled: true })).status).toBe(200);
    expect(await e2e.prisma.notificationRecipient.count({ where: { chatId: { not: null } } })).toBe(0);
    expect(await e2e.prisma.notificationRecipient.count({ where: { status: 'unlinked' } })).toBeGreaterThanOrEqual(withChat);
    expect(await e2e.prisma.notificationRecipient.count({ where: { status: 'pendingLink' } })).toBe(pending);

    const events = await e2e.prisma.event.findMany({ where: { type: 'notificationRecipient.botReplaced' } });
    expect(events).toHaveLength(1);
    expect(events[0]!.affectedCount).toBe(withChat);
    expect(events[0]!.summary).toBe(`Подключён другой Telegram-бот — получатели отвязаны от чатов: ${withChat}`);

    // Опрос перешёл на новый бот.
    await until(() => fake.calls.some((call) => call.method === 'getUpdates' && call.token === SECOND_TOKEN));
  });

  it('CHECK: получатель Telegram в pendingLink без кода — отказ БД', async () => {
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'Без кода', channel: 'telegram', status: 'pendingLink', telegramKind: 'private' },
      }),
    );
    // Чат в pendingLink, вид не из списка, чужой канал — тоже.
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: {
          name: 'С чатом',
          channel: 'telegram',
          status: 'pendingLink',
          telegramKind: 'private',
          chatId: 1n,
          linkCodeHash: 'a'.repeat(64),
          linkCodeExpiresAt: new Date(),
        },
      }),
    );
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({
        data: { name: 'Канал', channel: 'telegram', status: 'unlinked', telegramKind: 'channel' },
      }),
    );
    await expectRejects(() =>
      e2e.prisma.notificationRecipient.create({ data: { name: 'Почта', channel: 'email', status: 'unlinked' } }),
    );
  });
});
