import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectRejects } from '../../../testing/expect-rejects';
import { OutboxRepository, type OutboxDocumentRow, type OutboxMessageRow } from './outbox.repository';

let database: IsolatedPrisma;
let prisma: PrismaClient;
const repository = new OutboxRepository();
let chatSeq = 9100n;

beforeAll(async () => {
  database = await createIsolatedPrisma('outbox-repository');
  prisma = database.prisma;
});

afterAll(async () => {
  await database?.close();
});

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

function messageRow(recipientId: string, overrides: Partial<OutboxMessageRow> = {}): OutboxMessageRow {
  return {
    id: Bun.randomUUIDv7(),
    recipientId,
    priority: 'normal',
    icon: '🚪',
    title: 'Дверь открыта',
    at: new Date('2026-10-17T08:00:00.000Z'),
    late: false,
    trigger: 'doorOpen',
    sourceKind: 'rule',
    sourceId: 'rule-1',
    sourceLabel: 'Правило',
    createdAt: new Date('2026-10-17T08:00:01.000Z'),
    photoDeviceId: null,
    photoSerialNo: null,
    photoDeviceTime: null,
    documentId: null,
    missedBatchId: null,
    lines: ['первая', 'вторая'],
    ...overrides,
  };
}

function documentRow(overrides: Partial<OutboxDocumentRow> = {}): OutboxDocumentRow {
  return {
    id: Bun.randomUUIDv7(),
    name: 'report.pdf',
    mime: 'application/pdf',
    bytes: new Uint8Array([37, 80, 68, 70, 0, 255]),
    verificationNumber: '1234-5678',
    verificationUrl: 'https://example.test/v/1234-5678',
    createdAt: new Date('2026-10-17T08:00:00.000Z'),
    ...overrides,
  };
}

describe('notification_outbox — ограничения', () => {
  it('priority вне списка — отказ', async () => {
    const recipientId = await createRecipient();
    await expectRejects(() => repository.insertMessages(prisma, [messageRow(recipientId, { priority: 'urgent' })]));
  });

  it('source_kind вне списка — отказ', async () => {
    const recipientId = await createRecipient();
    await expectRejects(() => repository.insertMessages(prisma, [messageRow(recipientId, { sourceKind: 'manual' })]));
  });

  it('ключ кадра частично — отказ', async () => {
    const recipientId = await createRecipient();
    await expectRejects(() =>
      repository.insertMessages(prisma, [
        messageRow(recipientId, { photoDeviceId: Bun.randomUUIDv7(), photoSerialNo: 42n, photoDeviceTime: null }),
      ]),
    );
  });

  it('адрес проверки без номера — отказ', async () => {
    await expectRejects(() => repository.insertDocuments(prisma, [documentRow({ verificationNumber: null })]));
  });

  it('удаление получателя удаляет его сообщения и строки', async () => {
    const recipientId = await createRecipient();
    const row = messageRow(recipientId);
    await repository.insertMessages(prisma, [row]);
    await prisma.notificationRecipient.delete({ where: { id: recipientId } });
    expect(await prisma.notificationOutboxMessage.count({ where: { id: row.id } })).toBe(0);
    expect(await prisma.notificationOutboxLine.count({ where: { outboxId: row.id } })).toBe(0);
  });

  it('документ со ссылкой не удаляется', async () => {
    const recipientId = await createRecipient();
    const document = documentRow();
    await repository.insertDocuments(prisma, [document]);
    await repository.insertMessages(prisma, [messageRow(recipientId, { documentId: document.id })]);
    await expectRejects(() => prisma.notificationOutboxDocument.delete({ where: { id: document.id } }));
  });
});

describe('OutboxRepository', () => {
  it('insertMessages и findAll — строки по порядку, документ целиком', async () => {
    const recipientId = await createRecipient();
    const document = documentRow();
    const photoDeviceTime = new Date('2026-10-17T07:59:59.000Z');
    const withDocument = messageRow(recipientId, {
      priority: 'bulk',
      sourceKind: 'delivery',
      documentId: document.id,
      lines: ['один', 'два', 'три'],
      createdAt: new Date('2026-10-17T09:00:00.000Z'),
    });
    const withPhoto = messageRow(recipientId, {
      priority: 'alarm',
      trigger: null,
      sourceId: null,
      photoDeviceId: Bun.randomUUIDv7(),
      photoSerialNo: 77n,
      photoDeviceTime,
      lines: [],
      createdAt: new Date('2026-10-17T09:00:01.000Z'),
    });
    await repository.insertDocuments(prisma, [document]);
    await repository.insertMessages(prisma, [withPhoto, withDocument]);

    const stored = (await repository.findAll(prisma)).filter((row) => row.recipientId === recipientId);
    expect(stored.map((row) => row.id)).toEqual([withDocument.id, withPhoto.id]);

    const [first, second] = stored;
    expect(first?.lines).toEqual(['один', 'два', 'три']);
    expect(first?.document).toEqual(document);
    expect(first?.document?.bytes).toBeInstanceOf(Uint8Array);
    expect(first?.priority).toBe('bulk');

    expect(second?.lines).toEqual([]);
    expect(second?.document).toBeNull();
    expect(second?.photoSerialNo).toBe(77n);
    expect(second?.photoDeviceTime).toEqual(photoDeviceTime);
    expect(second?.trigger).toBeNull();
  });

  it('deleteMessages удаляет документ без ссылок и оставляет со ссылками', async () => {
    const recipientId = await createRecipient();
    const shared = documentRow();
    const lonely = documentRow();
    const keep = messageRow(recipientId, { documentId: shared.id });
    const goneShared = messageRow(recipientId, { documentId: shared.id });
    const goneLonely = messageRow(recipientId, { documentId: lonely.id });
    await repository.insertDocuments(prisma, [shared, lonely]);
    await repository.insertMessages(prisma, [keep, goneShared, goneLonely]);

    await repository.deleteMessages(prisma, [goneShared.id, goneLonely.id], [shared.id, lonely.id]);

    expect(await prisma.notificationOutboxMessage.count({ where: { recipientId } })).toBe(1);
    expect(await prisma.notificationOutboxLine.count({ where: { outboxId: goneShared.id } })).toBe(0);
    expect(await prisma.notificationOutboxDocument.count({ where: { id: shared.id } })).toBe(1);
    expect(await prisma.notificationOutboxDocument.count({ where: { id: lonely.id } })).toBe(0);
  });

  it('existingRecipientIds — только существующие', async () => {
    const first = await createRecipient();
    const second = await createRecipient();
    const missing = Bun.randomUUIDv7();
    expect(await repository.existingRecipientIds(prisma, [first, missing, second])).toEqual(new Set([first, second]));
    expect(await repository.existingRecipientIds(prisma, [])).toEqual(new Set());
  });
});
