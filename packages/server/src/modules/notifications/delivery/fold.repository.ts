import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';

/** Строка `notification_fold_items` — как её пишет хранилище. */
export interface FoldItemRow {
  id: string;
  kind: string;
  ruleId: string;
  recipientId: string;
  deviceId: string | null;
  deviceName: string | null;
  dueAt: Date;
  occurredAt: Date;
  priority: string;
  icon: string;
  text: string;
  door: string | null;
  direction: string | null;
  passageLike: boolean;
  photoDeviceId: string | null;
  photoSerialNo: bigint | null;
  photoDeviceTime: Date | null;
}

/**
 * Накопленное для сводок (шаг 189, ADR-0035, п. 9). Транзакцию открывает
 * `OutboxStore`: строки сводок пишутся в той же пачке, что и сообщения.
 */
@Injectable()
export class FoldRepository {
  /** Из списка — те правила, что ещё есть: FK отверг бы всю пачку. */
  async existingRuleIds(db: PrismaLike, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.notificationRule.findMany({ where: { id: { in: [...ids] } }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  async existingRecipientIds(db: PrismaLike, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.notificationRecipient.findMany({ where: { id: { in: [...ids] } }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  /** Из списка — сообщения очереди, что ещё в БД (получателя могли удалить вместе с ними). */
  async existingOutboxIds(db: PrismaLike, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.notificationOutboxMessage.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async insertItems(db: PrismaLike, rows: readonly FoldItemRow[]): Promise<void> {
    if (rows.length === 0) return;
    await db.notificationFoldItem.createMany({ data: [...rows] });
  }

  /** Сводка собрана в сообщение: строки становятся его частью, не копируются. */
  async attachItems(db: PrismaLike, outboxId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await db.notificationFoldItem.updateMany({ where: { id: { in: [...ids] } }, data: { outboxId } });
  }

  async deleteItems(db: PrismaLike, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await db.notificationFoldItem.deleteMany({ where: { id: { in: [...ids] } } });
  }

  /** Ждущее сводки — не собранное в сообщение, по времени события. */
  async findPending(db: PrismaLike): Promise<FoldItemRow[]> {
    const rows = await db.notificationFoldItem.findMany({
      where: { outboxId: null },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ outboxId: _outboxId, ...row }) => row);
  }
}
