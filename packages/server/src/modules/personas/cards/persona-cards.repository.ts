import { Injectable } from '@nestjs/common';
import type { PersonaCard } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Карты доступа сотрудника (шаг 65). Лимит пяти карт и уникальность номера
 * держит БД (slot 1..5 + unique), здесь только чтение/запись без проверок.
 *
 * Владелец карты читается отсюда без фильтра `deletedAt`: у мягко удалённого
 * сотрудника карт нет — их отзывает PersonasService.remove в той же транзакции.
 * ФИО владельца для ошибки берётся через PersonasRepository, а не join-ом здесь:
 * запросы к `personas` — только через него (CLAUDE.md).
 */
@Injectable()
export class PersonaCardsRepository {
  async findByNumber(db: PrismaLike, number: string): Promise<PersonaCard | null> {
    return db.personaCard.findUnique({ where: { number } });
  }

  async findForPersona(db: PrismaLike, personaId: string, cardId: string): Promise<PersonaCard | null> {
    return db.personaCard.findFirst({ where: { id: cardId, personaId } });
  }

  async findAllForPersona(db: PrismaLike, personaId: string): Promise<PersonaCard[]> {
    return db.personaCard.findMany({ where: { personaId }, orderBy: { slot: 'asc' } });
  }

  async create(db: PrismaLike, data: { personaId: string; slot: number; number: string }): Promise<PersonaCard> {
    return db.personaCard.create({ data });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.personaCard.delete({ where: { id } });
  }

  async deleteAllForPersona(db: PrismaLike, personaId: string): Promise<void> {
    await db.personaCard.deleteMany({ where: { personaId } });
  }

  /** Карты многих сотрудников одним запросом (удаление пачкой, шаг 76). */
  async findAllForPersonas(db: PrismaLike, personaIds: readonly string[]): Promise<PersonaCard[]> {
    return db.personaCard.findMany({
      where: { personaId: { in: [...personaIds] } },
      orderBy: [{ personaId: 'asc' }, { slot: 'asc' }],
    });
  }

  async deleteAllForPersonas(db: PrismaLike, personaIds: readonly string[]): Promise<void> {
    await db.personaCard.deleteMany({ where: { personaId: { in: [...personaIds] } } });
  }
}
