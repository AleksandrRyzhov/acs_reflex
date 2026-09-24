import { Injectable } from '@nestjs/common';
import { localDateString, type PersonaFilter } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';
import { DepartmentsRepository } from '../departments/departments.repository';
import { buildPersonaFilterWhere } from './persona-filter.where';

/**
 * Единственный способ превратить PersonaFilter в условие Prisma (шаг 63).
 * Список сотрудников и массовые операции (шаг 75) зовут именно его —
 * иначе предпросмотр и применение могут разойтись.
 */
@Injectable()
export class PersonaFilterService {
  constructor(private readonly departments: DepartmentsRepository) {}

  /**
   * `today` — параметр, а не вызов часов внутри: массовая операция
   * фиксирует одно «сегодня» для предпросмотра и применения, а тесты
   * проверяют границы на любой дате.
   *
   * По умолчанию — местная дата по часам сервера, а не CURRENT_DATE:
   * контейнер Postgres живёт в UTC, и с 00:00 до 03:00 по Минску
   * «сегодня» у него — ещё вчера.
   */
  async toWhere(
    db: PrismaLike,
    filter: PersonaFilter,
    today: string = localDateString(new Date()),
  ): Promise<Prisma.PersonaWhereInput> {
    const departmentIds = filter.departments?.withDescendants
      ? await this.departments.findSubtreeIdsMany(db, filter.departments.ids)
      : undefined;

    return buildPersonaFilterWhere(filter, { departmentIds, today });
  }
}
