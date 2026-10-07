import { Injectable } from '@nestjs/common';
import type { Position } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/**
 * Доступ к таблице positions.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `docs/PATTERNS.md`.
 */
@Injectable()
export class PositionsRepository {
  async findAll(db: PrismaLike): Promise<Position[]> {
    return db.position.findMany({ orderBy: { name: 'asc' } });
  }

  async findById(db: PrismaLike, id: string): Promise<Position | null> {
    return db.position.findUnique({ where: { id } });
  }

  async create(db: PrismaLike, name: string): Promise<Position> {
    return db.position.create({ data: { name } });
  }

  async update(db: PrismaLike, id: string, name: string): Promise<Position> {
    return db.position.update({ where: { id }, data: { name } });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.position.delete({ where: { id } });
  }
}
