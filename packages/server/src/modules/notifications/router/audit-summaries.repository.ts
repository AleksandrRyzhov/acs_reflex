import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';

/**
 * Готовые `summary` записей журнала по ключам из `audit.committed` (шаг 168):
 * текст сообщения о блокировке входа — тот же, что в журнале. Один запрос на
 * пакет; `occurred_at` в условии — по нему отсекаются партиции.
 */
@Injectable()
export class AuditSummariesRepository {
  async findByKeys(
    db: PrismaLike,
    keys: readonly AuditCommittedEntry['eventKey'][],
  ): Promise<Array<{ occurredAt: Date; summary: string }>> {
    if (keys.length === 0) return [];
    const rows = await db.event.findMany({
      where: { OR: keys.map((key) => ({ occurredAt: key.occurredAt, id: key.id })) },
      select: { occurredAt: true, id: true, summary: true },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    return rows.flatMap((row) => (row.summary === null ? [] : [{ occurredAt: row.occurredAt, summary: row.summary }]));
  }
}
