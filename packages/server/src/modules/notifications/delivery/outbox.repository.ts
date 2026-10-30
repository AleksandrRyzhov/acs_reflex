import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';

/** Документ неотправленных сообщений — как его пишет хранилище. */
export interface OutboxDocumentRow {
  id: string;
  name: string;
  mime: string;
  bytes: Uint8Array;
  verificationNumber: string | null;
  verificationUrl: string | null;
  createdAt: Date;
}

/** Неотправленное сообщение — колонки `notification_outbox` и строки текста. */
export interface OutboxMessageRow {
  id: string;
  recipientId: string;
  priority: string;
  icon: string;
  title: string;
  at: Date;
  late: boolean;
  trigger: string | null;
  sourceKind: string;
  sourceId: string | null;
  sourceLabel: string;
  createdAt: Date;
  photoDeviceId: string | null;
  photoSerialNo: bigint | null;
  photoDeviceTime: Date | null;
  documentId: string | null;
  missedBatchId: string | null;
  lines: readonly string[];
}

/** Строка письма-сводки, привязанная к сообщению (шаг 190). */
export interface OutboxDigestItemRow {
  id: string;
  occurredAt: Date;
  icon: string;
  text: string;
  door: string | null;
  direction: string | null;
  photoDeviceId: string | null;
  photoSerialNo: bigint | null;
  photoDeviceTime: Date | null;
}

/** Сообщение, прочитанное при запуске: с документом целиком и строками письма-сводки (по времени события). */
export type StoredOutboxRow = Omit<OutboxMessageRow, 'documentId'> & {
  document: OutboxDocumentRow | null;
  digestItems: OutboxDigestItemRow[];
};

/**
 * Таблицы неотправленного (шаг 183, ADR-0035): `notification_outbox`, строки
 * текста и документы. Транзакцию открывает `OutboxStore`.
 */
@Injectable()
export class OutboxRepository {
  /** Из списка — те получатели, что ещё есть: удалённому писать нечего, а FK отверг бы всю пачку. */
  async existingRecipientIds(db: PrismaLike, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.notificationRecipient.findMany({ where: { id: { in: [...ids] } }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  async insertDocuments(db: PrismaLike, documents: readonly OutboxDocumentRow[]): Promise<void> {
    if (documents.length === 0) return;
    await db.notificationOutboxDocument.createMany({
      data: documents.map((document) => ({ ...document, bytes: document.bytes as Uint8Array<ArrayBuffer> })),
    });
  }

  async insertMessages(db: PrismaLike, messages: readonly OutboxMessageRow[]): Promise<void> {
    if (messages.length === 0) return;
    await db.notificationOutboxMessage.createMany({ data: messages.map(({ lines: _lines, ...row }) => row) });
    const lines = messages.flatMap((message) =>
      message.lines.map((text, position) => ({ outboxId: message.id, position, text })),
    );
    if (lines.length > 0) await db.notificationOutboxLine.createMany({ data: lines });
  }

  /** Удаляет сообщения (строки текста — каскадом) и документы, на которые больше никто не ссылается. */
  async deleteMessages(db: PrismaLike, ids: readonly string[], documentIds: readonly string[]): Promise<void> {
    if (ids.length > 0) await db.notificationOutboxMessage.deleteMany({ where: { id: { in: [...ids] } } });
    if (documentIds.length > 0) {
      await db.notificationOutboxDocument.deleteMany({
        where: { id: { in: [...documentIds] }, messages: { none: {} } },
      });
    }
  }

  /** Всё, что ждёт, — по порядку постановки (id — UUID v7, растёт со временем). */
  async findAll(db: PrismaLike): Promise<StoredOutboxRow[]> {
    const rows = await db.notificationOutboxMessage.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        lines: { orderBy: { position: 'asc' } },
        document: true,
        foldItems: {
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            occurredAt: true,
            icon: true,
            text: true,
            door: true,
            direction: true,
            photoDeviceId: true,
            photoSerialNo: true,
            photoDeviceTime: true,
          },
        },
      },
    });
    return rows.map(({ lines, documentId: _documentId, document, foldItems, ...row }) => ({
      ...row,
      lines: lines.map((line) => line.text),
      document: document ? { ...document, bytes: new Uint8Array(document.bytes) } : null,
      digestItems: foldItems,
    }));
  }
}
