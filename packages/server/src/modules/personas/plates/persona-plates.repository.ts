import { Injectable } from '@nestjs/common';
import type { PersonaPlate } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Автономера сотрудника (шаг 66). Лимит пяти номеров и уникальность
 * нормализованного номера держит БД (slot 1..5 + unique), здесь только
 * чтение/запись без проверок. `number` сюда приходит уже нормализованным.
 *
 * Владелец читается без фильтра `deletedAt` по той же причине, что у карт:
 * у мягко удалённого сотрудника номеров нет — их отзывает PersonasService.remove.
 */
@Injectable()
export class PersonaPlatesRepository {
  async findByNumber(db: PrismaLike, number: string): Promise<PersonaPlate | null> {
    return db.personaPlate.findUnique({ where: { number } });
  }

  async findForPersona(db: PrismaLike, personaId: string, plateId: string): Promise<PersonaPlate | null> {
    return db.personaPlate.findFirst({ where: { id: plateId, personaId } });
  }

  async findAllForPersona(db: PrismaLike, personaId: string): Promise<PersonaPlate[]> {
    return db.personaPlate.findMany({ where: { personaId }, orderBy: { slot: 'asc' } });
  }

  async create(
    db: PrismaLike,
    data: { personaId: string; slot: number; number: string; originalNumber: string },
  ): Promise<PersonaPlate> {
    return db.personaPlate.create({ data });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.personaPlate.delete({ where: { id } });
  }

  async deleteAllForPersona(db: PrismaLike, personaId: string): Promise<void> {
    await db.personaPlate.deleteMany({ where: { personaId } });
  }

  /** Автономера многих сотрудников одним запросом (удаление пачкой, шаг 76). */
  async findAllForPersonas(db: PrismaLike, personaIds: readonly string[]): Promise<PersonaPlate[]> {
    return db.personaPlate.findMany({
      where: { personaId: { in: [...personaIds] } },
      orderBy: [{ personaId: 'asc' }, { slot: 'asc' }],
    });
  }

  async deleteAllForPersonas(db: PrismaLike, personaIds: readonly string[]): Promise<void> {
    await db.personaPlate.deleteMany({ where: { personaId: { in: [...personaIds] } } });
  }
}
