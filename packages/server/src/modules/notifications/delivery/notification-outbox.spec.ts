import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { FakeDirectory, FakeTransport, fakeMessage as message } from '../../../testing/outbox-fakes';
import { settle, VirtualClock } from '../../../testing/virtual-clock';
import { AuditWriter } from '../../audit/audit.writer';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import {
  channelPauseMs,
  DeliveryError,
  NotificationOutbox,
  RECIPIENT_QUEUE_LIMIT,
  type OutgoingNotification,
} from './notification-outbox';
import { NotificationRecipientDirectory } from './notification-recipient-directory';
import type { OutboxPersistence, StoredMessage } from './outbox-store';

/** Хранилище в памяти: запоминает `track`/`settle`/`flushAll`; `loadPending` отдаёт `pending`. */
class FakeStore implements OutboxPersistence {
  readonly tracked = new Map<string, OutgoingNotification>();
  readonly settled = new Set<string>();
  flushes = 0;
  pending: StoredMessage[] = [];

  track(id: string, message: OutgoingNotification): void {
    this.tracked.set(id, message);
  }

  settle(id: string): void {
    this.settled.add(id);
  }

  async flushAll(): Promise<void> {
    this.flushes += 1;
  }

  async loadPending(): Promise<StoredMessage[]> {
    return this.pending;
  }

  /** Заголовки поставленных, которые ещё ждут итога (останутся в БД). */
  unsettled(): string[] {
    return [...this.tracked].filter(([id]) => !this.settled.has(id)).map(([, m]) => m.content.title);
  }

  /** Заголовки поставленных, получивших итог (удалены из БД). */
  settledTitles(): string[] {
    return [...this.tracked].filter(([id]) => this.settled.has(id)).map(([, m]) => m.content.title);
  }
}

function setup(spacingMs = 0): {
  clock: VirtualClock;
  directory: FakeDirectory;
  transport: FakeTransport;
  outbox: NotificationOutbox;
  store: FakeStore;
} {
  const clock = new VirtualClock();
  const directory = new FakeDirectory();
  const store = new FakeStore();
  const outbox = new NotificationOutbox(directory, clock, store);
  const transport = new FakeTransport('telegram', clock, spacingMs);
  outbox.registerTransport(transport);
  return { clock, directory, transport, outbox, store };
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

  it('temporary — отсрочки 2 с … 30 мин без предела срока', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    const b = directory.add('b');
    let down = true;
    transport.fail = () => (down ? DeliveryError.temporary('452') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'обычное'));
    outbox.enqueue(message(clock, b, 'тревога', 'alarm'));
    await clock.advance(3 * 60 * 60_000);

    const tries = (title: string): number[] =>
      transport.attempts.filter((attempt) => attempt.title === title).map((attempt) => (attempt.at - start) / 1000);
    // 2, 4, 8 … 1024 с, затем по 30 мин.
    expect(tries('обычное')).toEqual([0, 2, 6, 14, 30, 62, 126, 254, 510, 1022, 2046, 3846, 5646, 7446, 9246]);
    expect(tries('тревога')).toEqual(tries('обычное'));
    // Через 3 ч сообщения всё ещё ждут: выброса по возрасту нет.
    expect(outbox.history().some((record) => record.outcome !== 'retrying')).toBe(false);
    expect(outbox.stats().queued).toBe(2);

    down = false;
    await clock.advance(30 * 60_000);
    expect(transport.titles().sort()).toEqual(['обычное', 'тревога']);
    expect(transport.sent[0]!.at - start).toBe(11_046_000);
    expect(outbox.stats().queued).toBe(0);
  });

  it('channelPauseMs: 1 мин, 30 мин предел, разброс ±20 %', () => {
    const exact = (): number => 0.5;
    expect(channelPauseMs(0, exact)).toBe(60_000);
    expect(channelPauseMs(1, exact)).toBe(120_000);
    expect(channelPauseMs(4, exact)).toBe(16 * 60_000);
    expect(channelPauseMs(5, exact)).toBe(30 * 60_000);
    expect(channelPauseMs(40, exact)).toBe(30 * 60_000);
    expect(channelPauseMs(0, () => 0)).toBe(48_000);
    expect(channelPauseMs(0, () => 0.999_999)).toBeLessThanOrEqual(72_000);
    expect(channelPauseMs(5, () => 0)).toBe(24 * 60_000);
    for (let n = 0; n < 1000; n++) {
      const pause = channelPauseMs(0, Math.random);
      expect(pause).toBeGreaterThanOrEqual(48_000);
      expect(pause).toBeLessThanOrEqual(72_000);
    }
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

  it('channelUnavailable — пауза канала растёт 1, 2, 4 … 30 мин', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const a = directory.add('a');
    transport.fail = (_message, attempt) => (attempt === 1 ? DeliveryError.channelUnavailable('network') : undefined);
    // По истечении паузы — проверка связи (шаг 187); неудачная удлиняет паузу.
    transport.probeFail = (attempt) => (attempt <= 6 ? DeliveryError.channelUnavailable('network') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'обычное'));
    await clock.advance(3 * 60 * 60_000);

    // Паузы 1, 2, 4, 8, 16, 30, 30 мин.
    expect(transport.probes.map((at) => (at - start) / 60_000)).toEqual([1, 3, 7, 15, 31, 61, 91]);
    expect(transport.attempts.map((attempt) => (attempt.at - start) / 60_000)).toEqual([0, 91]);
    expect(transport.titles()).toEqual(['обычное']);
    expect(outbox.history().filter((record) => record.outcome === 'retrying')).toHaveLength(1);
  });

  it('пауза истекла — проверка связи, а не сообщение', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const a = directory.add('a');
    transport.fail = (m, attempt) =>
      m.content.title === 'первое' && attempt === 1 ? DeliveryError.channelUnavailable('network') : undefined;
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'первое'));
    await clock.advance(0);
    expect(outbox.isPaused('telegram')).toBe(true);
    outbox.enqueue(message(clock, a, 'второе'));

    await clock.advance(60_000 - 1);
    expect(transport.probes).toEqual([]);
    expect(transport.attempts).toHaveLength(1);
    await clock.advance(1);
    // Сначала проверка, затем сообщения — в тот же момент.
    expect(transport.probes).toEqual([start + 60_000]);
    expect(transport.attempts.map((attempt) => attempt.at - start)).toEqual([0, 60_000, 60_000]);
    expect(transport.titles()).toEqual(['первое', 'второе']);
    expect(outbox.isPaused('telegram')).toBe(false);
  });

  it('проверка удалась — вся очередь канала уходит в темпе', async () => {
    const { clock, directory, transport, outbox } = setup(1_000);
    outbox.random = () => 0.5;
    const a = directory.add('a');
    const b = directory.add('b');
    transport.fail = (m, attempt) =>
      m.content.title === 'a1' && attempt === 1 ? DeliveryError.channelUnavailable('502') : undefined;
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'a1'));
    await clock.advance(0);
    // Пока нет связи, копится очередь обоих получателей.
    await clock.advance(10_000);
    for (const title of ['a2', 'a3']) outbox.enqueue(message(clock, a, title));
    for (const title of ['b1', 'b2', 'b3']) outbox.enqueue(message(clock, b, title));
    await clock.advance(10 * 60_000);

    expect(transport.probes).toHaveLength(1);
    const times = (id: string): number[] =>
      transport.sent.filter((sent) => sent.recipientId === id).map((sent) => sent.at - start);
    expect(times(a)).toEqual([60_000, 61_000, 62_000]);
    expect(times(b)).toEqual([60_000, 61_000, 62_000]);
    expect(outbox.stats().queued).toBe(0);
  });

  it('проверка не удалась — пауза растёт, сообщений не было', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const a = directory.add('a');
    const b = directory.add('b');
    transport.fail = (_message, attempt) => (attempt === 1 ? DeliveryError.channelUnavailable('network') : undefined);
    transport.probeFail = () => DeliveryError.channelUnavailable('timeout');
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'первое'));
    await clock.advance(0);
    outbox.enqueue(message(clock, b, 'второе'));
    await clock.advance(7 * 60_000);

    // Проверки через 1, затем 2, затем 4 мин; ни одного сообщения после первого отказа.
    expect(transport.probes.map((at) => (at - start) / 60_000)).toEqual([1, 3, 7]);
    expect(transport.attempts.map((attempt) => attempt.title)).toEqual(['первое']);
    expect(outbox.isPaused('telegram')).toBe(true);
    expect(outbox.history().filter((record) => record.outcome === 'retrying')).toHaveLength(1);
    expect(outbox.stats().queued).toBe(2);
  });

  it('одна проверка на канал, сколько бы получателей ни ждало', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const recipients = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => directory.add(id));
    transport.fail = (m, attempt) =>
      m.content.title === 'для a' && attempt === 1 ? DeliveryError.channelUnavailable('network') : undefined;
    let fails = 2;
    transport.probeFail = () => (fails-- > 0 ? DeliveryError.channelUnavailable('network') : undefined);
    outbox.enqueue(message(clock, recipients[0]!, 'для a'));
    await clock.advance(0);
    for (const id of recipients.slice(1)) outbox.enqueue(message(clock, id, 'для ' + id));
    await clock.advance(0);

    await clock.advance(60_000);
    expect(transport.probes).toHaveLength(1);
    await clock.advance(2 * 60_000);
    expect(transport.probes).toHaveLength(2);
    await clock.advance(4 * 60_000);
    expect(transport.probes).toHaveLength(3);
    expect(transport.titles().sort()).toEqual(recipients.map((id) => 'для ' + id).sort());
  });

  it('markChannelUp снимает адресные отсрочки', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    transport.fail = (_message, attempt) => (attempt <= 5 ? DeliveryError.temporary('452') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'ящик'));
    // Попытки в 0, 2, 6, 14, 30 с; следующая была бы в 62 с.
    await clock.advance(31_000);
    expect(transport.attempts.map((attempt) => (attempt.at - start) / 1000)).toEqual([0, 2, 6, 14, 30]);

    outbox.markChannelUp('telegram');
    await clock.advance(0);
    expect(transport.sent).toEqual([{ recipientId: a, title: 'ящик', at: start + 31_000 }]);
  });

  it('пауза по retry_after не сбрасывается восстановлением связи', async () => {
    const { clock, directory, transport, outbox } = setup();
    const a = directory.add('a');
    transport.fail = (_message, attempt) => (attempt === 1 ? DeliveryError.rateLimited(30_000, '429') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, a, 'частое'));
    await clock.advance(10_000);

    outbox.markChannelUp('telegram');
    await clock.advance(19_999);
    expect(transport.sent).toEqual([]);
    await clock.advance(1);
    expect(transport.sent.map((sent) => sent.at - start)).toEqual([30_000]);
  });

  it('другой канал работает, пока этот на паузе', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const email = new FakeTransport('email', clock);
    outbox.registerTransport(email);
    const tg1 = directory.add('tg1');
    const tg2 = directory.add('tg2');
    const mail = directory.add('mail', { channel: 'email' });
    transport.fail = () => (transport.attempts.length === 1 ? DeliveryError.channelUnavailable('401') : undefined);
    const start = clock.now();
    outbox.enqueue(message(clock, tg1, 'telegram-1'));
    await clock.advance(0);
    outbox.enqueue(message(clock, tg2, 'telegram-2'));
    outbox.enqueue(message(clock, mail, 'почта'));
    await clock.advance(1_000);
    expect(email.titles()).toEqual(['почта']);
    expect(transport.sent).toEqual([]);
    // На паузе канала сообщения других получателей не пробуются.
    expect(transport.attempts).toHaveLength(1);

    await clock.advance(60_000);
    expect(transport.titles().sort()).toEqual(['telegram-1', 'telegram-2']);
    expect(Math.min(...transport.sent.map((sent) => sent.at - start))).toBe(60_000);
  });

  it('одна запись журнала на переход в паузу', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const recipients = ['a', 'b', 'c'].map((id) => directory.add(id));
    let release!: () => void;
    transport.gate = new Promise((resolve) => (release = resolve));
    for (const id of recipients) outbox.enqueue(message(clock, id, 'для ' + id));
    await clock.advance(0);
    expect(transport.attempts).toHaveLength(3);

    // Все три в полёте отказали разом: пауза одна, запись одна, пауза не выросла втрое.
    transport.fail = (_message, attempt) => (attempt === 1 ? DeliveryError.channelUnavailable('timeout') : undefined);
    transport.gate = null;
    const failedAt = clock.now();
    release();
    await clock.advance(0);
    const retrying = outbox.history().filter((record) => record.outcome === 'retrying');
    expect(retrying).toHaveLength(1);
    expect(retrying[0]!.errorCode).toBe('timeout');

    await clock.advance(60_000);
    expect(transport.titles().sort()).toEqual(['для a', 'для b', 'для c']);
    expect(Math.min(...transport.sent.map((sent) => sent.at - failedAt))).toBe(60_000);
  });

  it('удачная отправка обнуляет счёт пауз', async () => {
    const { clock, directory, transport, outbox } = setup();
    outbox.random = () => 0.5;
    const a = directory.add('a');
    transport.fail = (message, attempt) =>
      message.content.title === 'первое' && attempt <= 2 ? DeliveryError.channelUnavailable('network') : undefined;
    outbox.enqueue(message(clock, a, 'первое'));
    // Паузы 1 и 2 мин, затем доставлено.
    await clock.advance(3 * 60_000);
    expect(transport.titles()).toEqual(['первое']);

    transport.fail = (message, attempt) =>
      message.content.title === 'второе' && attempt === 1 ? DeliveryError.channelUnavailable('network') : undefined;
    const before = clock.now();
    outbox.enqueue(message(clock, a, 'второе'));
    await clock.advance(10 * 60_000);
    // Пауза снова 1 мин, а не 4.
    expect(transport.sent.at(-1)).toMatchObject({ title: 'второе', at: before + 60_000 });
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

  it('остановка: тревоги досылаются ≤ 5 с, остальное сохраняется', async () => {
    const { clock, directory, transport, outbox, store } = setup();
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
    // Обычное не выброшено, а осталось в хранилище; недосланная тревога получателю — тоже.
    expect(outbox.history().some((record) => record.title === 'обычное' && record.outcome === 'dropped')).toBe(false);
    expect(store.unsettled().sort()).toEqual(['обычное', 'тревога B']);
    expect(store.flushes).toBe(1);
    // После остановки новые сообщения не принимаются.
    outbox.enqueue(message(clock, a, 'после'));
    expect(outbox.history()[0]).toMatchObject({ title: 'после', errorCode: 'shutdown' });
    expect(store.tracked.size).toBe(3);
  });

  it('остановка без тревог не ждёт 5 с', async () => {
    const { clock, directory, transport, outbox, store } = setup();
    const a = directory.add('a');
    transport.fail = (_message, attempt) => (attempt === 1 ? DeliveryError.rateLimited(10_000, '429') : undefined);
    outbox.enqueue(message(clock, a, 'обычное'));
    await clock.advance(0);
    expect(transport.attempts).toHaveLength(1);

    let stopped = false;
    void outbox.onModuleDestroy().then(() => (stopped = true));
    await clock.advance(0);
    expect(stopped).toBe(true);
    expect(store.unsettled()).toEqual(['обычное']);
    await clock.advance(60_000);
    expect(transport.titles()).toEqual([]);
  });

  it('ответ бота и письмо с кодом не сохраняются', async () => {
    const { clock, outbox, store, transport } = setup();
    outbox.registerTransport(new FakeTransport('email', clock));
    const base = message(clock, 'x', 'ответ');
    outbox.enqueue({ content: base.content, source: base.source, createdAt: base.createdAt, telegramChat: { chatId: 77n, name: 'Чат', recipientId: null } });
    outbox.enqueue({
      content: { ...base.content, title: 'код' },
      source: base.source,
      createdAt: base.createdAt,
      directEmail: { address: 'guard@example.com', name: 'Охрана', recipientId: 'm' },
      mail: { kind: 'code', code: '123456' },
    });
    await clock.advance(1_000);
    expect(transport.titles()).toEqual(['ответ']);
    expect(store.tracked.size).toBe(0);
  });

  it('итог удаляет копию: отправлено, получатель не активен, rejected, recipientGone — все сообщения получателя', async () => {
    const { clock, directory, transport, outbox, store } = setup();
    const sent = directory.add('a');
    const inactive = directory.add('p', { status: 'pendingConfirm' });
    const rejected = directory.add('r');
    const gone = directory.add('g');
    transport.fail = (m) =>
      m.content.title === 'отклонено'
        ? DeliveryError.rejected('400')
        : m.content.title === 'потерян 1'
          ? DeliveryError.recipientGone('blocked', '403')
          : undefined;
    outbox.enqueue(message(clock, sent, 'отправлено'));
    outbox.enqueue(message(clock, inactive, 'не активен'));
    outbox.enqueue(message(clock, rejected, 'отклонено'));
    for (const n of [1, 2, 3]) outbox.enqueue(message(clock, gone, `потерян ${n}`));
    await clock.advance(1_000);

    expect(outbox.stats().queued).toBe(0);
    expect(store.tracked.size).toBe(6);
    expect(store.unsettled()).toEqual([]);
    expect(store.settledTitles().sort()).toEqual(
      ['отправлено', 'не активен', 'отклонено', 'потерян 1', 'потерян 2', 'потерян 3'].sort(),
    );
  });

  it('выброшенное переполнением удаляется из БД', async () => {
    const { clock, directory, transport, outbox, store } = setup();
    const a = directory.add('a');
    transport.gate = new Promise(() => undefined);
    outbox.enqueue(message(clock, a, 'в полёте'));
    await clock.advance(0);
    for (let n = 1; n <= RECIPIENT_QUEUE_LIMIT + 10; n++) outbox.enqueue(message(clock, a, `n${n}`));

    const overflow = outbox
      .history()
      .filter((record) => record.errorCode === 'overflow')
      .map((record) => record.title);
    expect(overflow).toHaveLength(11);
    const settledMessages = store.settledTitles().filter((title) => !title.startsWith('Пропущено'));
    expect(settledMessages.sort()).toEqual([...overflow].sort());
    // «Пропущено N» — тоже сохраняемое: заменённое удаляется, последнее ждёт.
    const notices = [...store.tracked.values()].filter((m) => m.content.title.startsWith('Пропущено'));
    expect(notices.length).toBeGreaterThan(1);
    expect(store.unsettled().filter((title) => title.startsWith('Пропущено'))).toEqual([
      'Пропущено 11 сообщений из-за перегрузки',
    ]);
  });

  it('сохранённое встаёт раньше нового и в прежнем порядке', async () => {
    const { clock, directory, transport, outbox, store } = setup();
    const a = directory.add('a');
    store.pending = [
      { id: 'stored-1', message: message(clock, a, 'старое 1') },
      { id: 'stored-2', message: message(clock, a, 'старое 2') },
    ];
    outbox.enqueue(message(clock, a, 'новое'));
    outbox.onApplicationBootstrap();
    await outbox.whenRestored();
    await clock.advance(1_000);
    expect(transport.titles()).toEqual(['старое 1', 'старое 2', 'новое']);
    expect([...store.settled].filter((id) => id.startsWith('stored-')).sort()).toEqual(['stored-1', 'stored-2']);
  });
});
