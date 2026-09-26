import { Injectable } from '@nestjs/common';
import type { PersonaHistoryType } from '@reflex/shared';
import type { PersonaChange } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Чтение истории сотрудника. Записи — только через PersonaHistoryWriter,
 * UPDATE/DELETE по persona_changes запрещены (persona-history.guard.spec.ts).
 */
@Injectable()
export class PersonaHistoryRepository {
  /**
   * Keyset-страница ленты: новые сверху, курсор — id последней показанной записи.
   * Берётся `take + 1` строк: лишняя показывает, есть ли следующая страница.
   */
  async findPage(
    db: PrismaLike,
    personaId: string,
    cursor: bigint | undefined,
    take: number,
  ): Promise<PersonaChange[]> {
    return db.personaChange.findMany({
      where: { personaId, ...(cursor !== undefined ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: take + 1,
    });
  }

  /**
   * Кто удалил каждого из сотрудников (корзина, шаг 78): снимок имени из
   * последней записи удаления, одиночного или пачкой. Одним запросом на
   * страницу (до 100 сотрудников) — первая запись на сотрудника выбирается
   * в JS. Сотрудника без записи удаления в карте нет — удалён до появления
   * истории (шаг 71); у записи без снимков (системное действие) значение `null`.
   */
  async findLatestDeletions(db: PrismaLike, personaIds: readonly string[]): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    if (personaIds.length === 0) return result;

    const rows = await db.personaChange.findMany({
      where: { personaId: { in: [...personaIds] }, type: { in: [...DELETION_TYPES] } },
      orderBy: { id: 'desc' },
      select: { personaId: true, actorNameSnapshot: true, actorLoginSnapshot: true },
    });
    for (const row of rows) {
      if (result.has(row.personaId)) continue;
      result.set(row.personaId, row.actorNameSnapshot ?? row.actorLoginSnapshot);
    }
    return result;
  }
}

const DELETION_TYPES = ['persona.deleted', 'persona.bulkDeleted'] as const satisfies readonly PersonaHistoryType[];
