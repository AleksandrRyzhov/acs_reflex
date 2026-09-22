import { Injectable } from '@nestjs/common';
import type { EventType, JournalCursor } from '@reflex/shared';
import { JOURNAL_PAGE_SIZE } from '@reflex/shared';
import type { Event, Prisma } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Разобранные и уже разрешённые по правам фильтры запроса журнала. */
export interface JournalFilter {
  readonly from: Date;
  readonly to: Date | undefined;
  /** Типы событий, видимые оператору и (если он выбрал) отфильтрованные им — пересечение уже посчитано в сервисе. */
  readonly visibleTypes: readonly EventType[];
  readonly actorUserId: string | undefined;
  readonly personaId: string | undefined;
  readonly userId: string | undefined;
  readonly search: string | undefined;
  readonly cursor: JournalCursor | undefined;
}

/**
 * Доступ к таблице `events` для чтения (журнал). Только `PrismaLike` без
 * транзакции — журнал ничего не пишет, `AuditWriter` (шаг 35) остаётся
 * единственным писателем в `events`/`event_outbox`.
 */
@Injectable()
export class JournalRepository {
  /** Возвращает на одну строку больше запрошенного размера страницы — по ней сервис узнаёт, есть ли следующая. */
  async findPage(db: PrismaLike, filter: JournalFilter): Promise<Event[]> {
    // Пустой список видимых типов — легальный случай (оператору не видно
    // ни одного типа событий из выбранных/каталога): запрос к БД не нужен,
    // Prisma на `in: []` и так вернула бы пусто, но так не тратим запрос.
    if (filter.visibleTypes.length === 0) return [];

    const where: Prisma.EventWhereInput = {
      occurredAt: filter.to ? { gte: filter.from, lte: filter.to } : { gte: filter.from },
      type: { in: [...filter.visibleTypes] },
      ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
      ...(filter.personaId ? { personaId: filter.personaId } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.search ? { summary: { contains: filter.search, mode: 'insensitive' } } : {}),
      ...(filter.cursor ? { OR: keysetCondition(filter.cursor) } : {}),
    };

    return db.event.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: JOURNAL_PAGE_SIZE + 1,
    });
  }
}

/**
 * Keyset-условие «строго после курсора» для составной сортировки
 * `(occurredAt desc, id desc)`: либо более раннее время, либо то же
 * время с меньшим id. Ровно так же ведёт себя обычная страница OFFSET,
 * но без чтения и отбрасывания уже показанных строк (задание шага 43).
 */
function keysetCondition(cursor: JournalCursor): Prisma.EventWhereInput[] {
  return [
    { occurredAt: { lt: new Date(cursor.occurredAt) } },
    { occurredAt: new Date(cursor.occurredAt), id: { lt: cursor.id } },
  ];
}
