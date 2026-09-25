import { Injectable } from '@nestjs/common';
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
}
