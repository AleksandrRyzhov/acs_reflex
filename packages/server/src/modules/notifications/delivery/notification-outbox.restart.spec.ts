import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { FakeDirectory, FakeTransport, fakeMessage } from '../../../testing/outbox-fakes';
import { VirtualClock } from '../../../testing/virtual-clock';
import type { OutgoingDocument, OutgoingNotification } from './delivery-types';
import { NotificationOutbox, SHUTDOWN_GRACE_MS } from './notification-outbox';
import { OutboxStore, type OutboxStoreSettings } from './outbox-store';
import { OutboxRepository } from './outbox.repository';

let database: IsolatedPrisma;
let prisma: PrismaClient;
let photoDir: string;
let photoPath: string;
const photoBytes = new Uint8Array([255, 216, 255, 224, 9, 8, 7]);
const photos = { find: async () => photoPath };
const settings: OutboxStoreSettings = { persistAfterMs: 3_000, flushMs: 1_000 };
let chatSeq = 9500n;

beforeAll(async () => {
  database = await createIsolatedPrisma('outbox-restart');
  prisma = database.prisma;
  photoDir = mkdtempSync(join(tmpdir(), 'outbox-restart-'));
  photoPath = join(photoDir, 'photo.jpg');
  writeFileSync(photoPath, photoBytes);
});

afterAll(async () => {
  await database?.close();
  if (photoDir) rmSync(photoDir, { recursive: true, force: true });
});

/** Активный получатель Telegram в БД — на него ссылается копия сообщения. */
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

interface Instance {
  readonly clock: VirtualClock;
  readonly store: OutboxStore;
  readonly outbox: NotificationOutbox;
  readonly transport: FakeTransport;
}

/** Один «запуск сервера»: своё хранилище и очередь на общей БД. */
function start(recipientIds: readonly string[]): Instance {
  const clock = new VirtualClock();
  const directory = new FakeDirectory();
  for (const id of recipientIds) directory.add(id);
  const store = new OutboxStore(prisma as never, new OutboxRepository(), photos, clock, settings);
  const outbox = new NotificationOutbox(directory, clock, store);
  const transport = new FakeTransport('telegram', clock);
  outbox.registerTransport(transport);
  return { clock, store, outbox, transport };
}

/** Первый запуск: транспорт «висит», сообщения поставлены, сервер остановлен. */
async function stopWithUnsent(recipientIds: readonly string[], build: (clock: VirtualClock) => OutgoingNotification[]): Promise<void> {
  const first = start(recipientIds);
  first.transport.gate = new Promise(() => undefined);
  for (const message of build(first.clock)) first.outbox.enqueue(message);
  await first.clock.advance(0);
  const stopping = first.outbox.onModuleDestroy();
  await first.clock.advance(SHUTDOWN_GRACE_MS);
  await stopping;
}

/** Второй запуск: сохранённое загружено и разослано, удаление доставленного записано. */
async function restartAndDeliver(recipientIds: readonly string[], count: number): Promise<Instance> {
  const second = start(recipientIds);
  second.outbox.onApplicationBootstrap();
  await second.outbox.whenRestored();
  for (let tick = 0; tick < 10 && second.transport.sent.length < count; tick++) {
    await second.clock.advance(settings.flushMs);
    await second.store.whenWritten();
  }
  for (let tick = 0; tick < 3; tick++) {
    await second.clock.advance(settings.flushMs);
    await second.store.whenWritten();
  }
  return second;
}

describe('NotificationOutbox: перезапуск', () => {
  it('остановка записывает всё неотправленное, новый запуск досылает', async () => {
    const recipientId = await createRecipient();
    await stopWithUnsent([recipientId], (clock) => ['1', '2', '3'].map((title) => fakeMessage(clock, recipientId, title)));
    expect(await prisma.notificationOutboxMessage.count({ where: { recipientId } })).toBe(3);

    const second = await restartAndDeliver([recipientId], 3);
    expect(second.transport.titles()).toEqual(['1', '2', '3']);
    expect(await prisma.notificationOutboxMessage.count()).toBe(0);
    await second.outbox.onModuleDestroy();
  });

  it('после перезапуска порядок и приоритет сохранены', async () => {
    const recipientId = await createRecipient();
    await stopWithUnsent([recipientId], (clock) => [
      fakeMessage(clock, recipientId, 'n1'),
      fakeMessage(clock, recipientId, 'n2'),
      fakeMessage(clock, recipientId, 'тревога', 'alarm'),
      fakeMessage(clock, recipientId, 'b1', 'bulk'),
      fakeMessage(clock, recipientId, 'n3'),
    ]);

    const second = await restartAndDeliver([recipientId], 5);
    expect(second.transport.titles()).toEqual(['тревога', 'n1', 'n2', 'n3', 'b1']);
    expect(await prisma.notificationOutboxMessage.count()).toBe(0);
    await second.outbox.onModuleDestroy();
  });

  it('кадр после перезапуска загружается по ключу', async () => {
    const recipientId = await createRecipient();
    const photoKey = { deviceId: Bun.randomUUIDv7(), serialNo: 77n, deviceTime: new Date('2026-10-17T05:57:12.000Z') };
    await stopWithUnsent([recipientId], (clock) => [
      { ...fakeMessage(clock, recipientId, 'с кадром'), photoKey, photo: async () => photoBytes },
    ]);

    const second = await restartAndDeliver([recipientId], 1);
    const delivered = second.transport.delivered[0];
    expect(delivered?.photoKey).toEqual(photoKey);
    expect(await delivered?.photo?.()).toEqual(photoBytes);
    await second.outbox.onModuleDestroy();
  });

  it('документ отчёта после перезапуска — те же байты и номер проверки', async () => {
    const first = await createRecipient();
    const second = await createRecipient();
    const document: OutgoingDocument = {
      name: 'report.pdf',
      mime: 'application/pdf',
      bytes: new Uint8Array([37, 80, 68, 70, 45, 49]),
      verification: { number: '4821-7730-1956', url: 'https://acs.example/verify/482177301956' },
    };
    await stopWithUnsent([first, second], (clock) => [
      { ...fakeMessage(clock, first, 'отчёт', 'bulk'), document },
      { ...fakeMessage(clock, second, 'отчёт', 'bulk'), document },
    ]);
    expect(await prisma.notificationOutboxDocument.count()).toBe(1);

    const restarted = await restartAndDeliver([first, second], 2);
    expect(restarted.transport.delivered).toHaveLength(2);
    for (const delivered of restarted.transport.delivered) {
      expect(delivered.document?.name).toBe('report.pdf');
      expect(delivered.document?.mime).toBe('application/pdf');
      expect(delivered.document?.bytes).toEqual(document.bytes);
      expect(delivered.document?.verification).toEqual(document.verification);
    }
    expect(await prisma.notificationOutboxMessage.count()).toBe(0);
    expect(await prisma.notificationOutboxDocument.count()).toBe(0);
    await restarted.outbox.onModuleDestroy();
  });
});
