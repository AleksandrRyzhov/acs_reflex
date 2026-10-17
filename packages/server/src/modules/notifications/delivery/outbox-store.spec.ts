import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { VirtualClock } from '../../../testing/virtual-clock';
import type { OutgoingDocument, OutgoingNotification } from './delivery-types';
import { OutboxStore, type OutboxStoreSettings } from './outbox-store';
import { OutboxRepository } from './outbox.repository';

let database: IsolatedPrisma;
let prisma: PrismaClient;
let photoDir: string;
let photoPath: string;
const photoBytes = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);
const photos = { find: async () => photoPath };
const settings: OutboxStoreSettings = { persistAfterMs: 3_000, flushMs: 1_000 };
let chatSeq = 9300n;

beforeAll(async () => {
  database = await createIsolatedPrisma('outbox-store');
  prisma = database.prisma;
  photoDir = mkdtempSync(join(tmpdir(), 'outbox-store-'));
  photoPath = join(photoDir, 'photo.jpg');
  writeFileSync(photoPath, photoBytes);
});

afterAll(async () => {
  await database?.close();
  if (photoDir) rmSync(photoDir, { recursive: true, force: true });
});

function createStore(clock: VirtualClock, repository = new OutboxRepository()): OutboxStore {
  return new OutboxStore(prisma as never, repository, photos, clock, settings);
}

/**
 * Время вперёд по тикам пачки: после каждого — дождаться записи (настоящая БД
 * отвечает дольше, чем `advance` даёт доработать промисам).
 */
async function advance(clock: VirtualClock, store: OutboxStore, ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += settings.flushMs) {
    await clock.advance(Math.min(settings.flushMs, ms - passed));
    await store.whenWritten();
  }
}

/** Активный получатель Telegram — как в `notification-outbox.spec.ts`. */
async function createRecipient(): Promise<string> {
  chatSeq += 1n;
  const recipient = await prisma.notificationRecipient.create({
    data: {
      name: `Охрана ${chatSeq}`,
      channel: 'telegram',
      status: 'active',
      telegramKind: 'private',
      chatId: chatSeq,
      linkedAt: new Date(),
      confirmedAt: new Date(),
    },
  });
  return recipient.id;
}

function message(recipientId: string, overrides: Partial<OutgoingNotification> = {}): OutgoingNotification {
  return {
    recipientId,
    content: {
      icon: '🚪',
      title: 'Дверь открыта',
      lines: ['Главный вход', '08:57:12, 17 октября'],
      at: '2026-10-17T05:57:12.000Z',
      late: false,
      priority: 'normal',
      trigger: 'doorOpen',
    },
    source: { kind: 'rule', id: 'rule-1', label: 'Двери' },
    createdAt: new Date('2026-10-17T05:57:13.000Z'),
    ...overrides,
  } as OutgoingNotification;
}

async function countFor(recipientId: string): Promise<number> {
  return prisma.notificationOutboxMessage.count({ where: { recipientId } });
}

describe('OutboxStore', () => {
  it('сообщение, ушедшее быстрее 3 с, в БД не пишется', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const recipientId = await createRecipient();
    const id = Bun.randomUUIDv7();
    store.track(id, message(recipientId));
    await advance(clock, store, 2_000);
    store.settle(id);
    await advance(clock, store, 5_000);
    expect(await countFor(recipientId)).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('ждущее дольше 3 с записывается одной пачкой', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const recipientId = await createRecipient();
    for (let i = 0; i < 3; i++) store.track(Bun.randomUUIDv7(), message(recipientId));
    await advance(clock, store, 2_000);
    expect(await countFor(recipientId)).toBe(0);
    await advance(clock, store, 2_000);
    expect(await countFor(recipientId)).toBe(3);
    const lines = await prisma.notificationOutboxLine.count({ where: { message: { recipientId } } });
    expect(lines).toBe(6);
    // Записано — таймер больше не идёт.
    expect(clock.pending).toBe(0);
  });

  it('доставленное удаляется пачкой', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const recipientId = await createRecipient();
    const ids = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    for (const id of ids) store.track(id, message(recipientId));
    await advance(clock, store, 4_000);
    expect(await countFor(recipientId)).toBe(2);
    for (const id of ids) store.settle(id);
    expect(await countFor(recipientId)).toBe(2);
    await advance(clock, store, 1_000);
    expect(await countFor(recipientId)).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('итог во время записи — строка удалена следующей пачкой', async () => {
    const clock = new VirtualClock();
    const recipientId = await createRecipient();
    const id = Bun.randomUUIDv7();
    let store: OutboxStore | null = null;
    // Итог приходит, пока транзакция пишет сообщение.
    const repository = new (class extends OutboxRepository {
      override async insertMessages(...args: Parameters<OutboxRepository['insertMessages']>): Promise<void> {
        await super.insertMessages(...args);
        store?.settle(id);
      }
    })();
    store = createStore(clock, repository);
    store.track(id, message(recipientId));
    await advance(clock, store, 3_000);
    expect(await countFor(recipientId)).toBe(1);
    await advance(clock, store, 1_000);
    expect(await countFor(recipientId)).toBe(0);
  });

  it('документ один на всех получателей и удаляется с последним сообщением', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const first = await createRecipient();
    const second = await createRecipient();
    const document: OutgoingDocument = {
      name: 'report.pdf',
      mime: 'application/pdf',
      bytes: new Uint8Array([37, 80, 68, 70]),
      verification: { number: '1234-5678', url: null },
    };
    const firstId = Bun.randomUUIDv7();
    const secondId = Bun.randomUUIDv7();
    store.track(firstId, message(first, { document }));
    store.track(secondId, message(second, { document }));
    await advance(clock, store, 4_000);
    const rows = await prisma.notificationOutboxMessage.findMany({ where: { id: { in: [firstId, secondId] } } });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.documentId).not.toBeNull();
    expect(rows[0]?.documentId).toBe(rows[1]?.documentId as string);
    const documentId = rows[0]?.documentId as string;

    store.settle(firstId);
    await advance(clock, store, 1_000);
    expect(await prisma.notificationOutboxDocument.count({ where: { id: documentId } })).toBe(1);
    store.settle(secondId);
    await advance(clock, store, 1_000);
    expect(await prisma.notificationOutboxDocument.count({ where: { id: documentId } })).toBe(0);
  });

  it('строки текста и кадр восстанавливаются как были', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const recipientId = await createRecipient();
    const id = Bun.randomUUIDv7();
    const photoKey = {
      deviceId: Bun.randomUUIDv7(),
      serialNo: 42n,
      deviceTime: new Date('2026-10-17T05:57:12.000Z'),
    };
    const original = message(recipientId, { photoKey, photo: async () => photoBytes });
    store.track(id, original);
    await advance(clock, store, 4_000);

    const restored = (await createStore(new VirtualClock()).loadPending()).find((stored) => stored.id === id);
    expect(restored).toBeDefined();
    const loaded = restored?.message as OutgoingNotification;
    expect(loaded.content).toEqual(original.content);
    expect(loaded.source).toEqual(original.source);
    expect(loaded.createdAt).toEqual(original.createdAt);
    expect(loaded.recipientId).toBe(recipientId);
    expect(loaded.photoKey).toEqual(photoKey);
    expect(await loaded.photo?.()).toEqual(photoBytes);
  });

  it('удалённый получатель не ломает пачку', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const kept = await createRecipient();
    const removed = await createRecipient();
    const removedId = Bun.randomUUIDv7();
    store.track(Bun.randomUUIDv7(), message(kept));
    store.track(removedId, message(removed));
    await prisma.notificationRecipient.delete({ where: { id: removed } });
    await advance(clock, store, 4_000);
    expect(await countFor(kept)).toBe(1);
    expect(await prisma.notificationOutboxMessage.count({ where: { id: removedId } })).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('нет БД — запись на следующем тике', async () => {
    const clock = new VirtualClock();
    let failures = 1;
    const repository = new (class extends OutboxRepository {
      override async insertMessages(...args: Parameters<OutboxRepository['insertMessages']>): Promise<void> {
        if (failures > 0) {
          failures -= 1;
          throw new Error('connection lost');
        }
        await super.insertMessages(...args);
      }
    })();
    const store = createStore(clock, repository);
    const recipientId = await createRecipient();
    store.track(Bun.randomUUIDv7(), message(recipientId));
    await advance(clock, store, 3_000);
    expect(failures).toBe(0);
    expect(await countFor(recipientId)).toBe(0);
    await advance(clock, store, 1_000);
    expect(await countFor(recipientId)).toBe(1);
  });

  it('flushAll пишет всё сразу, после него track не пишет', async () => {
    const clock = new VirtualClock();
    const store = createStore(clock);
    const recipientId = await createRecipient();
    store.track(Bun.randomUUIDv7(), message(recipientId));
    store.track(Bun.randomUUIDv7(), message(recipientId));
    await advance(clock, store, 500);
    await store.flushAll();
    expect(await countFor(recipientId)).toBe(2);
    store.track(Bun.randomUUIDv7(), message(recipientId));
    await advance(clock, store, 5_000);
    expect(await countFor(recipientId)).toBe(2);
    expect(clock.pending).toBe(0);
  });
});
