import { Injectable } from '@nestjs/common';
import { groupBulkConditions, localDateString, type BulkCondition, type PersonaFilter } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';
import { DepartmentsRepository } from '../departments/departments.repository';
import { bulkConditionToFilter } from './bulk/bulk-condition';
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

  /**
   * Условия массовой операции (шаг 75) → условие Prisma. «И» связывает
   * сильнее «ИЛИ»; каждое условие — через toWhere, своего перевода в SQL нет.
   * `today` обязателен: предпросмотр и применение считают на одну дату.
   */
  async toBulkWhere(
    db: PrismaLike,
    conditions: readonly BulkCondition[],
    today: string,
  ): Promise<Prisma.PersonaWhereInput> {
    const groups: Prisma.PersonaWhereInput[] = [];
    for (const group of groupBulkConditions(conditions)) {
      const parts: Prisma.PersonaWhereInput[] = [];
      for (const condition of group) {
        const filter = bulkConditionToFilter(condition);
        // Пустой `in` — «никто»: Prisma отвечает на него пустым результатом.
        parts.push(filter === null ? { id: { in: [] } } : await this.toWhere(db, filter, today));
      }
      groups.push({ AND: parts });
    }
    return { OR: groups };
  }
}
