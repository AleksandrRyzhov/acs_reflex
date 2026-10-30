import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectRejects } from '../../../testing/expect-rejects';
import { VirtualClock } from '../../../testing/virtual-clock';
import type { OutgoingNotification } from './delivery-types';
import { FoldStore, type FoldItem } from './fold-store';
import { FoldRepository } from './fold.repository';
import { OutboxStore, type OutboxStoreSettings } from './outbox-store';
import { OutboxRepository } from './outbox.repository';

let database: IsolatedPrisma;
let prisma: PrismaClient;
const photos = { find: async () => null };
const settings: OutboxStoreSettings = { persistAfterMs: 3_000, flushMs: 1_000 };
let seq = 9500n;

beforeAll(async () => {
  database = await createIsolatedPrisma('fold-store');
  prisma = database.prisma;
});

afterAll(async () => {
  await database?.close();
});

interface Stores {
  readonly clock: VirtualClock;
  readonly outbox: OutboxStore;
  readonly folds: FoldStore;
}

function createStores(): Stores {
  const clock = new VirtualClock();
  const outbox = new OutboxStore(prisma as never, new OutboxRepository(), photos, clock, settings);
  const folds = new FoldStore(prisma as never, new FoldRepository(), outbox);
  return { clock, outbox, folds };
}

/** Время вперёд по тикам пачки, дожидаясь записи после каждого (как в `outbox-store.spec.ts`). */
async function advance({ clock, outbox }: Stores, ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += settings.flushMs) {
    await clock.advance(Math.min(settings.flushMs, ms - passed));
    await outbox.whenWritten();
  }
}

/** Правило и активный получатель Telegram. */
async function createPair(): Promise<{ ruleId: string; recipientId: string }> {
  seq += 1n;
  const rule = await prisma.notificationRule.create({ data: { name: `Сводки ${seq}` } });
  const recipient = await prisma.notificationRecipient.create({
    data: {
      name: `Охрана ${seq}`,
      channel: 'telegram',
      status: 'active',
      telegramKind: 'private',
      chatId: seq,
      linkedAt: new Date(),
      confirmedAt: new Date(),
    },
  });
  return { ruleId: rule.id, recipientId: recipient.id };
}

function item(pair: { ruleId: string; recipientId: string }, overrides: Partial<FoldItem> = {}): FoldItem {
  return {
    id: Bun.randomUUIDv7(),
    kind: 'burst',
    ruleId: pair.ruleId,
    recipientId: pair.recipientId,
    dueAt: new Date('2026-10-17T06:00:00.000Z'),
    occurredAt: new Date('2026-10-17T05:59:00.000Z'),
    priority: 'normal',
    icon: '🚶',
    text: '08:59 Иванов И. И. → Офис',
    passageLike: true,
    ...overrides,
  };
}

/** Письмо-сводка в очередь: получатель тот же. */
function digestMessage(recipientId: string): OutgoingNotification {
  return {
    recipientId,
    content: {
      icon: '📋',
      title: 'Сводка',
      lines: ['3 события'],
      at: '2026-10-17T06:00:00.000Z',
      late: false,
      priority: 'normal',
      trigger: null,
    },
    source: { kind: 'rule', id: 'rule-1', label: 'Сводки' },
    createdAt: new Date('2026-10-17T06:00:00.000Z'),
  } as OutgoingNotification;
}

async function rowsFor(ruleId: string) {
  return prisma.notificationFoldItem.findMany({ where: { ruleId }, orderBy: { id: 'asc' } });
}

describe('FoldStore', () => {
  it('строки сводки пишутся пачкой раз в секунду', async () => {
    const stores = createStores();
    const pair = await createPair();
    stores.folds.add(item(pair));
    stores.folds.add(item(pair));
    await advance(stores, 0);
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);
    await stores.clock.advance(500);
    stores.folds.add(item(pair));
    await advance(stores, 500);
    // Отсрочки, как у сообщений, нет: всё — на ближайшем тике, одной пачкой.
    expect(await rowsFor(pair.ruleId)).toHaveLength(3);
    expect(stores.clock.pending).toBe(0);
  });

  it('consume без сообщения удаляет строки', async () => {
    const stores = createStores();
    const pair = await createPair();
    const saved = [item(pair), item(pair)];
    for (const entry of saved) stores.folds.add(entry);
    await advance(stores, 1_000);
    expect(await rowsFor(pair.ruleId)).toHaveLength(2);

    // Ещё не записанная строка просто забывается.
    const fresh = item(pair);
    stores.folds.add(fresh);
    stores.folds.consume([...saved.map((entry) => entry.id), fresh.id]);
    await advance(stores, 1_000);
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);
    expect(stores.clock.pending).toBe(0);
  });

  it('consume с сообщением привязывает строки, а не копирует', async () => {
    const stores = createStores();
    const pair = await createPair();
    const items = [item(pair, { kind: 'digest', text: 'Дверь открыта' }), item(pair, { kind: 'digest' })];
    for (const entry of items) stores.folds.add(entry);
    await advance(stores, 1_000);
    const messageId = Bun.randomUUIDv7();
    stores.outbox.track(messageId, digestMessage(pair.recipientId));
    stores.folds.consume(
      items.map((entry) => entry.id),
      messageId,
    );
    await advance(stores, 1_000);
    // Сообщение ещё не записано: привязка ждёт его записи.
    expect((await rowsFor(pair.ruleId)).map((row) => row.outboxId)).toEqual([null, null]);

    await advance(stores, 3_000);
    const rows = await rowsFor(pair.ruleId);
    expect(rows.map((row) => row.id)).toEqual(items.map((entry) => entry.id));
    expect(rows.map((row) => row.outboxId)).toEqual([messageId, messageId]);
    expect(await prisma.notificationFoldItem.count({ where: { recipientId: pair.recipientId } })).toBe(2);
    expect(stores.clock.pending).toBe(0);
  });

  it('consume с сообщением, ушедшим быстрее записи, удаляет строки', async () => {
    const stores = createStores();
    const pair = await createPair();
    const items = [item(pair), item(pair)];
    for (const entry of items) stores.folds.add(entry);
    await advance(stores, 1_000);
    const messageId = Bun.randomUUIDv7();
    stores.outbox.track(messageId, digestMessage(pair.recipientId));
    stores.folds.consume(
      items.map((entry) => entry.id),
      messageId,
    );
    await advance(stores, 1_000);
    stores.outbox.settle(messageId);
    await advance(stores, 1_000);
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);
    expect(await prisma.notificationOutboxMessage.count({ where: { id: messageId } })).toBe(0);
    expect(stores.clock.pending).toBe(0);
  });

  it('удаление правила удаляет накопленное', async () => {
    const stores = createStores();
    const pair = await createPair();
    stores.folds.add(item(pair));
    stores.folds.add(item(pair, { kind: 'stale', deviceId: Bun.randomUUIDv7(), deviceName: 'Вход', text: '' }));
    await advance(stores, 1_000);
    expect(await rowsFor(pair.ruleId)).toHaveLength(2);
    await prisma.notificationRule.delete({ where: { id: pair.ruleId } });
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);

    // Правило удалено до записи — строка не пишется, остальная пачка проходит.
    const other = await createPair();
    const gone = await createPair();
    stores.folds.add(item(other));
    stores.folds.add(item(gone));
    await prisma.notificationRule.delete({ where: { id: gone.ruleId } });
    await advance(stores, 1_000);
    expect(await rowsFor(other.ruleId)).toHaveLength(1);
    expect(await rowsFor(gone.ruleId)).toHaveLength(0);
  });

  it('удаление сообщения очереди удаляет привязанные строки', async () => {
    const stores = createStores();
    const pair = await createPair();
    const items = [item(pair, { kind: 'digest' }), item(pair, { kind: 'digest' })];
    for (const entry of items) stores.folds.add(entry);
    const messageId = Bun.randomUUIDv7();
    stores.outbox.track(messageId, digestMessage(pair.recipientId));
    await advance(stores, 4_000);
    stores.folds.consume(
      items.map((entry) => entry.id),
      messageId,
    );
    await advance(stores, 1_000);
    expect((await rowsFor(pair.ruleId)).map((row) => row.outboxId)).toEqual([messageId, messageId]);

    stores.outbox.settle(messageId);
    await advance(stores, 1_000);
    expect(await prisma.notificationOutboxMessage.count({ where: { id: messageId } })).toBe(0);
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);
  });

  it('kind stale без device_id — отказ', async () => {
    const pair = await createPair();
    const row = new FoldRepository();
    await expectRejects(() =>
      row.insertItems(prisma as never, [
        {
          id: Bun.randomUUIDv7(),
          kind: 'stale',
          ruleId: pair.ruleId,
          recipientId: pair.recipientId,
          deviceId: null,
          deviceName: 'Вход',
          dueAt: new Date(),
          occurredAt: new Date(),
          priority: 'normal',
          icon: '📡',
          text: '',
          door: null,
          direction: null,
          passageLike: false,
          photoDeviceId: null,
          photoSerialNo: null,
          photoDeviceTime: null,
          serialNo: null,
          trigger: null,
        },
      ]),
    );
    expect(await rowsFor(pair.ruleId)).toHaveLength(0);
  });

  it('CHECK: номер события и триггер — только у stale и только вместе (шаг 218)', async () => {
    const pair = await createPair();
    const repository = new FoldRepository();
    const item = (extra: { kind: string; deviceId: string | null; serialNo: bigint | null; trigger: string | null }) => ({
      id: Bun.randomUUIDv7(),
      ruleId: pair.ruleId,
      recipientId: pair.recipientId,
      deviceName: null,
      dueAt: new Date(),
      occurredAt: new Date(),
      priority: 'normal',
      icon: '',
      text: '',
      door: null,
      direction: null,
      passageLike: false,
      photoDeviceId: null,
      photoSerialNo: null,
      photoDeviceTime: null,
      ...extra,
    });
    const device = Bun.randomUUIDv7();
    await expectRejects(() =>
      repository.insertItems(prisma as never, [item({ kind: 'burst', deviceId: null, serialNo: 1n, trigger: 'passage' })]),
    );
    await expectRejects(() =>
      repository.insertItems(prisma as never, [item({ kind: 'stale', deviceId: device, serialNo: 1n, trigger: null })]),
    );
    await repository.insertItems(prisma as never, [item({ kind: 'stale', deviceId: device, serialNo: 1n, trigger: 'passage' })]);
    expect(await rowsFor(pair.ruleId)).toHaveLength(1);
  });

  it('loadPending — только непривязанные, по времени события', async () => {
    const stores = createStores();
    const pair = await createPair();
    const at = (minute: number) => new Date(`2026-10-17T05:${String(minute).padStart(2, '0')}:00.000Z`);
    const photoKey = { deviceId: Bun.randomUUIDv7(), serialNo: 77n, deviceTime: at(30) };
    const late = item(pair, { occurredAt: at(40) });
    const early = item(pair, {
      kind: 'digest',
      occurredAt: at(30),
      text: 'Дверь открыта',
      door: 'Главный вход',
      direction: 'Улица → Офис',
      passageLike: false,
      photoKey,
    });
    const middle = item(pair, { kind: 'stale', occurredAt: at(35), deviceId: Bun.randomUUIDv7(), deviceName: 'Вход', text: '' });
    const attached = item(pair, { occurredAt: at(20) });
    for (const entry of [late, early, middle, attached]) stores.folds.add(entry);
    await advance(stores, 1_000);
    const messageId = Bun.randomUUIDv7();
    stores.outbox.track(messageId, digestMessage(pair.recipientId));
    stores.folds.consume([attached.id], messageId);
    await advance(stores, 4_000);

    const loaded = (await createStores().folds.loadPending()).filter((entry) => entry.ruleId === pair.ruleId);
    expect(loaded.map((entry) => entry.id)).toEqual([early.id, middle.id, late.id]);
    expect(loaded[0]).toEqual(early);
    expect(loaded[1]).toEqual(middle);
  });
});
