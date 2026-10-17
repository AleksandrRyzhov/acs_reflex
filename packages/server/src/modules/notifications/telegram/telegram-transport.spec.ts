import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { Logger } from '@nestjs/common';
import type { NotificationContent } from '@reflex/shared';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { VirtualClock } from '../../../testing/virtual-clock';
import { AuditWriter } from '../../audit/audit.writer';
import {
  DELAYED_AFTER_MS,
  DeliveryError,
  NotificationOutbox,
  type ActiveRecipient,
  type OutgoingNotification,
} from '../delivery/notification-outbox';
import { NotificationRecipientDirectory } from '../delivery/notification-recipient-directory';
import type { OutboxClock } from '../delivery/outbox-clock';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import { TelegramApiError } from './telegram-api-error';
import type { TelegramBotService } from './telegram-bot.service';
import { TelegramClient } from './telegram-client';
import {
  TELEGRAM_CAPTION_LIMIT,
  TELEGRAM_GLOBAL_PER_SECOND,
  TELEGRAM_GROUP_SPACING_MS,
  TELEGRAM_PRIVATE_SPACING_MS,
  TELEGRAM_TEXT_LIMIT,
  TelegramTransport,
} from './telegram-transport';

const TOKEN = fakeBotToken(800400100, 't');

/** Часы, у которых пауза не ждёт, а сдвигает время: деление текста и общий лимит без настоящих секунд. */
class SteppingClock implements OutboxClock {
  time = Date.UTC(2026, 9, 13, 6, 0, 0);
  readonly sleeps: number[] = [];

  now(): number {
    return this.time;
  }

  async sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.time += Math.max(0, ms);
  }
}

const PRIVATE: ActiveRecipient = { id: 'r1', name: 'Иванов', channel: 'telegram', telegramChatId: 5001n, telegramKind: 'private', email: null };
const GROUP: ActiveRecipient = { id: 'r2', name: 'Охрана', channel: 'telegram', telegramChatId: -5002n, telegramKind: 'group', email: null };

function content(overrides: Partial<NotificationContent> = {}): NotificationContent {
  return {
    icon: '🟢',
    title: 'Иванов Иван Иванович пришёл',
    lines: ['Главный вход · Снаружи → Офис'],
    at: '2026-10-13T05:57:00.000Z',
    late: false,
    priority: 'normal',
    trigger: 'passage',
    ...overrides,
  };
}

function outgoing(extra: Partial<OutgoingNotification> = {}, recipientId = 'r1'): OutgoingNotification {
  return {
    recipientId,
    content: content(),
    source: { kind: 'test', label: 'Проверка связи' },
    createdAt: new Date(),
    ...extra,
  } as OutgoingNotification;
}

async function until(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function caught(action: () => Promise<unknown>): Promise<DeliveryError> {
  try {
    await action();
  } catch (error) {
    if (error instanceof DeliveryError) return error;
    throw error;
  }
  throw new Error('expected DeliveryError');
}

describe('TelegramTransport', () => {
  let fake: FakeTelegram;
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const repository = new NotificationRecipientsRepository();

  /** Транспорт с клиентом сохранённого бота на фейковом Telegram; очередь — только для migrate. */
  function transport(clock: OutboxClock, outbox?: NotificationOutbox): TelegramTransport {
    const client = new TelegramClient({ token: TOKEN, proxyUrl: null }, { baseUrl: fake.baseUrl });
    const bot = { activeClient: async () => client, onSaved: () => undefined } as unknown as TelegramBotService;
    const placeholder = { registerTransport: () => undefined } as unknown as NotificationOutbox;
    const created = new TelegramTransport(bot, prisma as never, repository, outbox ?? placeholder, clock);
    created.onModuleInit();
    return created;
  }

  beforeAll(async () => {
    fake = await startFakeTelegram();
    fake.registerBot(TOKEN, { username: 'reflex_transport_bot' });
    database = await createIsolatedPrisma('telegram-transport');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await fake?.stop();
    await database?.close();
  });

  afterEach(() => {
    fake.sent.length = 0;
  });

  it('темп личного чата и группы', async () => {
    const clock = new VirtualClock();
    const subject = transport(clock);
    expect(subject.pacing(PRIVATE).spacingMs).toBe(TELEGRAM_PRIVATE_SPACING_MS);
    expect(subject.pacing(GROUP).spacingMs).toBe(TELEGRAM_GROUP_SPACING_MS);
    expect(TELEGRAM_PRIVATE_SPACING_MS).toBe(1_100);
    expect(TELEGRAM_GROUP_SPACING_MS).toBe(3_100);
    expect(subject.maxInFlight).toBe(4);

    // Общий лимит: из 30 одновременных за первую секунду уходят 25, остальные — в следующую.
    const sending = Promise.all(
      Array.from({ length: 30 }, (_, n) =>
        subject.send({ ...PRIVATE, telegramChatId: BigInt(6000 + n) }, outgoing()),
      ),
    );
    await until(() => fake.sent.length === TELEGRAM_GLOBAL_PER_SECOND);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fake.sent).toHaveLength(TELEGRAM_GLOBAL_PER_SECOND);
    await clock.advance(1_000);
    await sending;
    expect(fake.sent).toHaveLength(30);
  });

  it('429 → rateLimited', async () => {
    fake.failNext({ code: 429, retryAfter: 7 }, 'sendMessage');
    const error = await caught(() => transport(new SteppingClock()).send(PRIVATE, outgoing()));
    expect(error.kind).toBe('rateLimited');
    expect(error.retryAfterMs).toBe(7_000);
    expect(error.code).toBe('429');
  });

  it('403 → blocked', async () => {
    const subject = transport(new SteppingClock());
    fake.failNext({ code: 403 }, 'sendMessage');
    const blocked = await caught(() => subject.send(PRIVATE, outgoing()));
    expect([blocked.kind, blocked.goneStatus]).toEqual(['recipientGone', 'blocked']);

    // Группа: бота исключили — `left`; «chat not found» — так же.
    fake.failNext({ code: 403, description: 'Forbidden: bot was kicked from the group chat' }, 'sendMessage');
    const kicked = await caught(() => subject.send(GROUP, outgoing()));
    expect([kicked.kind, kicked.goneStatus]).toEqual(['recipientGone', 'left']);
    fake.failNext({ code: 400 }, 'sendMessage');
    const missing = await caught(() => subject.send(PRIVATE, outgoing()));
    expect([missing.kind, missing.goneStatus]).toEqual(['recipientGone', 'blocked']);

    // Прочие 400 — отказ.
    fake.failNext({ code: 400, description: 'Bad Request: message is too long' }, 'sendMessage');
    expect(await caught(() => subject.send(PRIVATE, outgoing()))).toMatchObject({ kind: 'rejected', code: '400' });
  });

  it('сеть, таймаут и 5xx → channelUnavailable', async () => {
    const subject = transport(new SteppingClock());
    fake.failNext({ code: 502 }, 'sendMessage');
    expect(await caught(() => subject.send(PRIVATE, outgoing()))).toMatchObject({ kind: 'channelUnavailable', code: '502' });
    fake.failNext('drop', 'sendMessage');
    expect(await caught(() => subject.send(PRIVATE, outgoing()))).toMatchObject({ kind: 'channelUnavailable', code: 'network' });

    // Таймаут — клиент, не дождавшийся ответа (15 с настоящего ожидания в тесте не нужны).
    const hanging = {
      sendMessage: async () => {
        throw new TelegramApiError('sendMessage', 'timeout', null);
      },
    } as unknown as TelegramClient;
    const bot = { activeClient: async () => hanging, onSaved: () => undefined } as unknown as TelegramBotService;
    const placeholder = { registerTransport: () => undefined } as unknown as NotificationOutbox;
    const slow = new TelegramTransport(bot, prisma as never, repository, placeholder, new SteppingClock());
    expect(await caught(() => slow.send(PRIVATE, outgoing()))).toMatchObject({ kind: 'channelUnavailable', code: 'timeout' });
  });

  it('401 → channelUnavailable и новый клиент', async () => {
    const client = new TelegramClient({ token: TOKEN, proxyUrl: null }, { baseUrl: fake.baseUrl });
    let loads = 0;
    const bot = {
      activeClient: async () => {
        loads += 1;
        return client;
      },
      onSaved: () => undefined,
    } as unknown as TelegramBotService;
    const placeholder = { registerTransport: () => undefined } as unknown as NotificationOutbox;
    const subject = new TelegramTransport(bot, prisma as never, repository, placeholder, new SteppingClock());
    await subject.send(PRIVATE, outgoing());
    await subject.send(PRIVATE, outgoing());
    expect(loads).toBe(1);

    fake.failNext({ code: 401 }, 'sendMessage');
    expect(await caught(() => subject.send(PRIVATE, outgoing()))).toMatchObject({ kind: 'channelUnavailable', code: '401' });
    // Токен мог смениться: следующая отправка берёт клиент заново.
    await subject.send(PRIVATE, outgoing());
    expect(loads).toBe(2);
  });

  it('probe — getMe; бот выключен — channelOff', async () => {
    const subject = transport(new SteppingClock());
    const getMeCalls = (): number => fake.calls.filter((call) => call.method === 'getMe').length;
    const before = getMeCalls();
    await subject.probe();
    expect(getMeCalls()).toBe(before + 1);
    // Проверка — не сообщение: в чаты ничего не ушло.
    expect(fake.sent).toEqual([]);

    // Нет связи — тот же перевод ошибок, что у отправки.
    fake.failNext('drop', 'getMe');
    expect(await caught(() => subject.probe())).toMatchObject({ kind: 'channelUnavailable', code: 'network' });
    fake.failNext({ code: 502 }, 'getMe');
    expect(await caught(() => subject.probe())).toMatchObject({ kind: 'channelUnavailable', code: '502' });

    const off = { activeClient: async () => null, onSaved: () => undefined } as unknown as TelegramBotService;
    const placeholder = { registerTransport: () => undefined } as unknown as NotificationOutbox;
    const disabled = new TelegramTransport(off, prisma as never, repository, placeholder, new SteppingClock());
    expect(await caught(() => disabled.probe())).toMatchObject({ kind: 'rejected', code: 'channelOff' });
  });

  it('пометка «доставлено с задержкой» — позже 5 минут после постановки', async () => {
    const clock = new SteppingClock();
    const subject = transport(clock);
    await subject.send(PRIVATE, outgoing({ createdAt: new Date(clock.time - DELAYED_AFTER_MS) }));
    await subject.send(PRIVATE, outgoing({ createdAt: new Date(clock.time - DELAYED_AFTER_MS - 1) }));
    expect(fake.sent.map((sent) => sent.text.includes('доставлено с задержкой'))).toEqual([false, true]);
  });

  it('migrate_to_chat_id → новый chat_id в БД и доставка', async () => {
    const recipient = await prisma.notificationRecipient.create({
      data: {
        name: 'Охрана объекта',
        channel: 'telegram',
        status: 'active',
        telegramKind: 'group',
        chatId: -7002n,
        linkedAt: new Date(),
        confirmedAt: new Date(),
      },
    });
    const poker: OutboxPoker = { poke: () => undefined };
    const directory = new NotificationRecipientDirectory(
      prisma as never,
      repository,
      new AuditWriter(),
      new DomainEventsService(),
      poker,
    );
    const clock = new SteppingClock();
    const outbox = new NotificationOutbox(directory, clock);
    // Транспорт сам регистрируется в очереди (onModuleInit).
    transport(clock, outbox);

    fake.failNext({ code: 400, migrateToChatId: -1007002 }, 'sendMessage');
    outbox.enqueue(outgoing({}, recipient.id));
    await until(() => fake.sent.length === 1);
    expect(fake.sent[0]!.chatId).toBe('-1007002');
    expect((await prisma.notificationRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).chatId).toBe(-1007002n);
    expect(outbox.history().map((record) => [record.outcome, record.errorCode])).toEqual([
      ['sent', null],
      ['retrying', '400'],
    ]);
    // Без аудита: чат тот же.
    expect(await prisma.event.count({ where: { entityId: recipient.id } })).toBe(0);
    await outbox.onModuleDestroy();
  });

  it('не разобран HTML → повтор без разметки', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      fake.failNext({ code: 400, description: "Bad Request: can't parse entities: Unsupported start tag" }, 'sendMessage');
      await transport(new SteppingClock()).send(
        PRIVATE,
        outgoing({ content: content({ title: 'Петров <Пётр> & сыновья' }) }),
      );
      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]!.parseMode).toBeNull();
      expect(fake.sent[0]!.text).toBe('🟢 Петров <Пётр> & сыновья\nГлавный вход · Снаружи → Офис');
      const logged = warn.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('markup rejected');
      // Текст сообщения в лог не попадает.
      expect(logged).not.toContain('Петров');
    } finally {
      warn.mockRestore();
    }
  });

  it('длинный текст делится', async () => {
    const clock = new SteppingClock();
    const lines = Array.from({ length: 100 }, (_, n) => `${String(n).padStart(3, '0')} ${'а'.repeat(95)} &`);
    await transport(clock).send(PRIVATE, outgoing({ content: content({ lines }) }));

    expect(fake.sent.length).toBeGreaterThan(2);
    for (const sent of fake.sent) {
      expect(sent.method).toBe('sendMessage');
      expect(sent.text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
      expect(sent.parseMode).toBe('HTML');
    }
    // Части — по границам строк, вместе — всё сообщение, ничего не потеряно.
    const joined = fake.sent.map((sent) => sent.text).join('\n');
    expect(joined.split('\n')).toHaveLength(101);
    expect(joined).toContain(`099 ${'а'.repeat(95)} &amp;`);
    // Между частями — темп личного чата.
    expect(clock.sleeps).toEqual(Array(fake.sent.length - 1).fill(TELEGRAM_PRIVATE_SPACING_MS));
  });

  it('длинная подпись — фото и текст следом', async () => {
    const lines = Array.from({ length: 20 }, (_, n) => `Строка ${n} ${'б'.repeat(60)}`);
    await transport(new SteppingClock()).send(
      PRIVATE,
      outgoing({ content: content({ lines }), photo: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }),
    );
    expect(fake.sent.map((sent) => sent.method)).toEqual(['sendPhoto', 'sendMessage']);
    expect(fake.sent[0]!.text).toBe('🟢 <b>Иванов Иван Иванович пришёл</b>');
    expect(fake.sent[0]!.file).toMatchObject({ mime: 'image/jpeg', size: 4 });
    expect(fake.sent[1]!.text.split('\n')).toHaveLength(20);
    expect(fake.sent[1]!.text.length).toBeGreaterThan(TELEGRAM_CAPTION_LIMIT);

    // Короткая подпись — одно фото со всем текстом.
    fake.sent.length = 0;
    await transport(new SteppingClock()).send(PRIVATE, outgoing({ photo: async () => new Uint8Array([0xff, 0xd8]) }));
    // В multipart-форме перевод строки передаётся как CRLF (стандарт FormData) — Telegram понимает оба.
    expect(fake.sent.map((sent) => [sent.method, sent.text.replace(/\r\n/g, '\n')])).toEqual([
      ['sendPhoto', '🟢 <b>Иванов Иван Иванович пришёл</b>\nГлавный вход · Снаружи → Офис'],
    ]);

    // Документ — так же, с подписью.
    fake.sent.length = 0;
    await transport(new SteppingClock()).send(
      PRIVATE,
      outgoing({ document: { name: 'report.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) } }),
    );
    expect(fake.sent[0]).toMatchObject({ method: 'sendDocument', file: { name: 'report.pdf', size: 3 } });
  });

  it('кадр не загрузился — текст', async () => {
    const subject = transport(new SteppingClock());
    await subject.send(PRIVATE, outgoing({ photo: async () => { throw new Error('ENOENT'); } }));
    await subject.send(PRIVATE, outgoing({ photo: async () => null }));
    expect(fake.sent.map((sent) => sent.method)).toEqual(['sendMessage', 'sendMessage']);
    expect(fake.sent[0]!.text).toBe('🟢 <b>Иванов Иван Иванович пришёл</b>\nГлавный вход · Снаружи → Офис');
  });
});
