import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeliveryChannel, NotificationPriority, NotificationRecipientStatus } from '@reflex/shared';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { settle, VirtualClock } from '../../../testing/virtual-clock';
import { AuditWriter } from '../../audit/audit.writer';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import {
  DeliveryError,
  NotificationOutbox,
  RECIPIENT_QUEUE_LIMIT,
  type ActiveRecipient,
  type NotificationTransport,
  type OutgoingNotification,
  type RecipientDirectory,
  type RecipientSnapshot,
} from './notification-outbox';
import { NotificationRecipientDirectory } from './notification-recipient-directory';

/** Подставной транспорт: запоминает отправки с моментом, отказы — по сценарию. */
class FakeTransport implements NotificationTransport {
  readonly sent: { recipientId: string | null; title: string; at: number }[] = [];
  readonly attempts: { title: string; at: number }[] = [];
  /** Что ответить на попытку: `undefined` — доставлено. */
  fail: (message: OutgoingNotification, attempt: number) => DeliveryError | undefined = () => undefined;
  /** Пока задан — отправка висит (переполнение очереди). */
  gate: Promise<void> | null = null;

  constructor(
    readonly channel: DeliveryChannel,
    private readonly clock: VirtualClock,
    private readonly spacingMs = 0,
    readonly maxInFlight = 4,
  ) {}

  pacing(): { spacingMs: number } {
    return { spacingMs: this.spacingMs };
  }

  async send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void> {
    const title = message.content.title;
    this.attempts.push({ title, at: this.clock.now() });
    if (this.gate) await this.gate;
    const error = this.fail(message, this.attempts.filter((attempt) => attempt.title === title).length);
    if (error) throw error;
    this.sent.push({ recipientId: recipient.id, title, at: this.clock.now() });
  }

  titles(): string[] {
    return this.sent.map((sent) => sent.title);
  }
}

/** Справочник в памяти. */
class FakeDirectory implements RecipientDirectory {
  readonly recipients = new Map<string, RecipientSnapshot>();
  readonly gone: { id: string; status: string }[] = [];

  add(id: string, options: { status?: NotificationRecipientStatus; channel?: DeliveryChannel } = {}): string {
    this.recipients.set(id, {
      id,
      name: `Получатель ${id}`,
      channel: options.channel ?? 'telegram',
      status: options.status ?? 'active',
      telegramChatId: 1000n + BigInt(this.recipients.size),
      telegramKind: 'private',
      email: null,
    });
    return id;
  }

  async find(id: string): Promise<RecipientSnapshot | null> {
    return this.recipients.get(id) ?? null;
  }

  async markGone(recipient: ActiveRecipient & { id: string }, status: 'blocked' | 'left'): Promise<void> {
    this.gone.push({ id: recipient.id, status });
  }

  forget(): void {}
}

function message(
  clock: VirtualClock,
  recipientId: string,
  title: string,
  priority: NotificationPriority = 'normal',
): OutgoingNotification {
  return {
    recipientId,
    content: { icon: '🟢', title, lines: [], at: new Date(clock.now()).toISOString(), late: false, priority, trigger: null },
    source: { kind: 'test', label: 'Проверка связи' },
    createdAt: new Date(clock.now()),
  };
}

function setup(spacingMs = 0): {
  clock: VirtualClock;
  directory: FakeDirectory;
  transport: FakeTransport;
  outbox: NotificationOutbox;
} {
  const clock = new VirtualClock();
  const directory = new FakeDirectory();
  const outbox = new NotificationOutbox(directory, clock);
  const transport = new FakeTransport('telegram', clock, spacingMs);
  outbox.registerTransport(transport);
  return { clock, directory, transport, outbox };
}

describe('NotificationOutbox', () => {
  it('порядок внутри получателя', async () => {
    const { clock, directory, transport, outbox } = setup(1_000);
    const a = directory.add('a');
    for (const title of ['1', '2', '3', '4']) outbox.enqueue(message(clock, a, title));
    await clock.advance(10_000);
    expect(transport.titles()).toEqual(['1', '2', '3', '4']);
    expect(outbox.history().map((record) => record.outcome)).toEqual(['sent', 'sent', 'sent', 'sent']);
  });

  it('тревога обгоняет обычные', async () => {
    const { clock, directory, transport, outbox } = setup(1_000);
    const a = directory.add('a');
    outbox.enqueue(message(clock, a, 'n1'));
    outbox.enqueue(message(clock, a, 'b1', 'bulk'));
    outbox.enqueue(message(clock, a, 'n2'));
    outbox.enqueue(message(clock, a, 'alarm', 'alarm'));
    await clock.advance(1_500);
    outbox.enqueue(message(clock, a, 'alarm2', 'alarm'));
    await clock.advance(10_000);
    expect(transport.titles()).toEqual(['alarm', 'n1', 'alarm2', 'n2', 'b1']);
  });

  it('темп по spacingMs, разные получатели параллельно', async () => {
    const { clock, directory, transport, outbox } = setup(1_100);
    const a = directory.add('a');
    const b = directory.add('b');
    const start = clock.now();
    for (const n of [1, 2, 3]) {
      outbox.enqueue(message(clock, a, `a${n}`));
      outbox.enqueue(message(clock, b, `b${n}`));
    }
    await clock.advance(10_000);
    const times = (id: string): number[] =>
      transport.sent.filter((sent) => sent.recipientId === id).map((sent) => sent.at - start);
    expect(times(a)).toEqual([0, 1_100, 2_200]);
    expect(times(b)).toEqual([0, 1_100, 2_200]);

    // Темп держится и между «пачками»: очередь получателя опустела, а интервал — нет.
    const before = clock.now();
    outbox.enqueue(message(clock, a, 'a4'));
    await clock.advance(10_000);
    expect(transport.sent.at(-1)!.at - before).toBe(0);
    outbox.enqueue(message(clock, a, 'a5'));
    await clock.advance(10_000);
    expect(transport.sent.at(-1)!.at - transport.sent.at(-2)!.at).toBeGreaterThanOrEqual(1_100);
  });

  it('rateLimited — пауза и повтор', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    transport.fail = (message, attempt) =>
      message.content.title === 'первое' && attempt === 1 ? DeliveryError.rateLimited(5_000, '429') : undefined;
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'первое'));
    outbox.enqueue(message(clock, a, 'второе'));
    await clock.advance(4_999);
    expect(transport.sent).toEqual([]);
    await clock.advance(1);
    expect(transport.titles()).toEqual(['первое', 'второе']);
    expect(transport.sent[0]!.at - start).toBe(5_000);
    expect(outbox.history().at(-1)).toMatchObject({ outcome: 'retrying', errorCode: '429', title: 'первое' });
  });

  it('temporary — отсрочки и выброс по пределу приоритета', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    const b = directory.add('b');
    transport.fail = () => DeliveryError.temporary('network');
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'обычное'));
    outbox.enqueue(message(clock, b, 'тревога', 'alarm'));
    await clock.advance(11 * 60_000);

    const tries = (title: string): number[] =>
      transport.attempts.filter((attempt) => attempt.title === title).map((attempt) => (attempt.at - start) / 1000);
    // 2, 4, 8, 16, 32, затем по 60 с.
    expect(tries('обычное')).toEqual([0, 2, 6, 14, 30, 62, 122, 182, 242, 302, 362, 422, 482, 542]);
    // Обычное старше 10 мин — выброшено, тревога (предел 30 мин) ещё повторяется.
    expect(tries('обычное').at(-1)).toBeLessThanOrEqual(600);
    const records = outbox.history();
    expect(records.find((record) => record.title === 'обычное' && record.outcome === 'failed')?.errorCode).toBe(
      'expired',
    );
    expect(records.some((record) => record.title === 'тревога' && record.outcome === 'failed')).toBe(false);

    await clock.advance(20 * 60_000);
    expect(tries('тревога').at(-1)).toBeLessThanOrEqual(1_800);
    expect(outbox.history().find((record) => record.title === 'тревога')).toMatchObject({
      outcome: 'failed',
      errorCode: 'expired',
    });
    expect(outbox.stats().queued).toBe(0);
  });

  describe('с БД', () => {
    let database: IsolatedPrisma;
    let prisma: PrismaClient;

    beforeAll(async () => {
      database = await createIsolatedPrisma('notification-outbox');
      prisma = database.prisma;
    });

    afterAll(async () => {
      await database?.close();
    });

    it('recipientGone — статус, аудит, очередь очищена', async () => {
      const recipient = await prisma.notificationRecipient.create({
        data: {
          name: 'Охрана',
          channel: 'telegram',
          status: 'active',
          telegramKind: 'private',
          chatId: 7001n,
          linkedAt: new Date(),
          confirmedAt: new Date(),
        },
      });
      const poker: OutboxPoker = { poke: () => undefined };
      const directory = new NotificationRecipientDirectory(
        prisma as never,
        new NotificationRecipientsRepository(),
        new AuditWriter(),
        new DomainEventsService(),
        poker,
      );
      const clock = new VirtualClock();
      const outbox = new NotificationOutbox(directory, clock);
      const transport = new FakeTransport('telegram', clock);
      transport.fail = () => DeliveryError.recipientGone('blocked', '403');
      outbox.registerTransport(transport);

      for (const title of ['1', '2', '3']) outbox.enqueue(message(clock, recipient.id, title));
      const deadline = Date.now() + 5_000;
      while ((await prisma.notificationRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status !== 'blocked') {
        if (Date.now() > deadline) throw new Error('recipient not marked blocked');
        await clock.advance(0);
      }
      await settle();

      expect(transport.attempts.map((attempt) => attempt.title)).toEqual(['1']);
      expect(outbox.stats().queued).toBe(0);
      const outcomes = outbox.history().map((record) => [record.title, record.outcome, record.errorCode]);
      expect(outcomes).toEqual([
        ['3', 'dropped', 'recipientGone'],
        ['2', 'dropped', 'recipientGone'],
        ['1', 'failed', '403'],
      ]);
      const lost = await prisma.event.findMany({ where: { type: 'notificationRecipient.lost', entityId: recipient.id } });
      expect(lost).toHaveLength(1);
      expect(lost[0]!.actorUserId).toBeNull();

      // Справочник перечитан по audit.committed: новое сообщение — «получатель не активен».
      outbox.enqueue(message(clock, recipient.id, '4'));
      while (outbox.history()[0]!.title !== '4') {
        if (Date.now() > deadline) throw new Error('message 4 not processed');
        await clock.advance(0);
      }
      expect(outbox.history()[0]).toMatchObject({ title: '4', outcome: 'dropped', errorCode: 'recipientInactive' });
    });
  });

  it('channelDown — пауза канала, другой канал идёт', async () => {
    const { clock, directory, transport, outbox } = setup();
    const email = new FakeTransport('email', clock);
    outbox.registerTransport(email);
    const tg1 = directory.add('tg1');
    const tg2 = directory.add('tg2');
    const mail = directory.add('mail', { channel: 'email' });
    transport.fail = () => (transport.attempts.length === 1 ? DeliveryError.channelDown('401') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, tg1, 'telegram-1'));
    await clock.advance(0);
    outbox.enqueue(message(clock, tg2, 'telegram-2'));
    outbox.enqueue(message(clock, mail, 'почта'));
    await clock.advance(1_000);
    expect(email.titles()).toEqual(['почта']);
    expect(transport.sent).toEqual([]);

    await clock.advance(60_000);
    expect(transport.titles().sort()).toEqual(['telegram-1', 'telegram-2']);
    expect(Math.min(...transport.sent.map((sent) => sent.at - start))).toBe(60_000);
  });

  it('переполнение — одно сообщение о пропуске', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    let release!: () => void;
    transport.gate = new Promise((resolve) => (release = resolve));
    outbox.enqueue(message(clock, a, 'в полёте'));
    await clock.advance(0);
    outbox.enqueue(message(clock, a, 'тревога', 'alarm'));
    for (let n = 1; n <= RECIPIENT_QUEUE_LIMIT + 10; n++) outbox.enqueue(message(clock, a, `n${n}`));

    expect(outbox.stats().queued).toBe(RECIPIENT_QUEUE_LIMIT);
    const overflow = outbox.history().filter((record) => record.errorCode === 'overflow');
    // 211 ждущих при пределе 200: 199 + тревога, одно место — сообщению о пропуске.
    expect(overflow.map((record) => record.title)).toEqual(
      Array.from({ length: 12 }, (_, i) => `n${12 - i}`),
    );

    transport.gate = null;
    release();
    await clock.advance(1_000);
    const titles = transport.titles();
    expect(titles).toHaveLength(1 + RECIPIENT_QUEUE_LIMIT);
    expect(titles.slice(0, 3)).toEqual(['в полёте', 'тревога', 'n13']);
    expect(titles.at(-1)).toBe('Пропущено 12 сообщений из-за перегрузки');
    expect(titles.filter((title) => title.startsWith('Пропущено'))).toHaveLength(1);
  });

  it('получатель не active — выброшено', async () => {
    const { clock, directory, transport, outbox } = setup();
    const pending = directory.add('p', { status: 'pendingConfirm' });
    outbox.enqueue(message(clock, pending, 'не дойдёт'));
    outbox.enqueue(message(clock, 'удалённый', 'тоже'));
    await clock.advance(1_000);
    expect(transport.attempts).toEqual([]);
    expect(outbox.history().map((record) => [record.recipientName, record.outcome, record.errorCode])).toEqual([
      ['', 'dropped', 'recipientInactive'],
      ['Получатель p', 'dropped', 'recipientInactive'],
    ]);
    expect(outbox.stats().channels.find((channel) => channel.channel === 'telegram')?.dropped).toBe(1);
  });

  it('канал без транспорта — запись', async () => {
    const { clock, directory, transport, outbox } = setup();
    const mail = directory.add('mail', { channel: 'email' });
    outbox.enqueue(message(clock, mail, 'письмо'));
    await clock.advance(1_000);
    expect(transport.attempts).toEqual([]);
    expect(outbox.history()[0]).toMatchObject({
      recipientId: mail,
      channel: 'email',
      outcome: 'dropped',
      errorCode: 'channelNotConfigured',
    });
  });

  it('журнал хранит 500', async () => {
    const { clock, directory, outbox } = setup();
    const pending = directory.add('p', { status: 'blocked' });
    for (let n = 1; n <= 620; n++) {
      outbox.enqueue(message(clock, pending, `m${n}`));
      if (n % 50 === 0) await clock.advance(0);
    }
    await clock.advance(1_000);
    const history = outbox.history();
    expect(history).toHaveLength(500);
    expect(history[0]!.title).toBe('m620');
    expect(history.at(-1)!.title).toBe('m121');
    // Заголовок — не длиннее 80 символов.
    outbox.enqueue(message(clock, pending, 'Д'.repeat(200)));
    await clock.advance(0);
    expect(outbox.history()[0]!.title).toBe('Д'.repeat(80));
  });

  it('остановка досылает тревоги ≤ 5 с', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    const b = directory.add('b');
    transport.fail = (message, attempt) =>
      attempt === 1 ? DeliveryError.rateLimited(message.content.title === 'тревога A' ? 3_000 : 10_000, '429') : undefined;
    outbox.enqueue(message(clock, a, 'тревога A', 'alarm'));
    outbox.enqueue(message(clock, a, 'обычное', 'normal'));
    outbox.enqueue(message(clock, b, 'тревога B', 'alarm'));
    await clock.advance(0);

    let stopped = false;
    const stopping = outbox.onModuleDestroy().then(() => (stopped = true));
    await clock.advance(4_999);
    expect(stopped).toBe(false);
    expect(transport.titles()).toEqual(['тревога A']);
    await clock.advance(1);
    await stopping;
    expect(stopped).toBe(true);
    await clock.advance(60_000);
    expect(transport.titles()).toEqual(['тревога A']);
    expect(outbox.history().find((record) => record.title === 'обычное')).toMatchObject({
      outcome: 'dropped',
      errorCode: 'shutdown',
    });
    // После остановки новые сообщения не принимаются.
    outbox.enqueue(message(clock, a, 'после'));
    expect(outbox.history()[0]).toMatchObject({ title: 'после', errorCode: 'shutdown' });
  });
});
