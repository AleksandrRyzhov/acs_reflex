import type { PrismaLike } from '../../database/transaction.types';

/**
 * Партиционированные таблицы журнала (ADR-0008, ADR-0047, п. 7): оперативный
 * журнал и его архив. Имя попадает в текст DDL как идентификатор, поэтому —
 * только значение отсюда (белый список), а не строка от вызывающего.
 */
export const JOURNAL_TABLES = ['events', 'events_archive'] as const;

export type JournalTable = (typeof JOURNAL_TABLES)[number];

export type JournalPartition = { name: string; upperBound: Date };

/**
 * Партиции таблицы с верхней границей.
 *
 * Родитель ищется по имени + current_schema(), а не 'events'::regclass:
 * regclass резолвится по search_path в момент планирования запроса,
 * и в изолированной тестовой схеме это один раз привело к попаданию в чужую
 * (public) events (ADR-0008, «Что делать разработчику»).
 *
 * Верхняя граница вынимается через split_part по одинарной кавычке, а не
 * regexp_match: pg_get_expr отдаёт текст вида
 * "FOR VALUES FROM ('2026-09-01 00:00:00') TO ('2026-10-01 00:00:00')",
 * где 4-й фрагмент между кавычками — искомая дата. Обратный слеш перед скобкой
 * в regex внутри JS template literal молча терялся (ADR-0008).
 */
export function listJournalPartitions(db: PrismaLike, table: JournalTable): Promise<JournalPartition[]> {
  return db.$queryRaw<JournalPartition[]>`
    SELECT
      c.relname AS name,
      split_part(pg_get_expr(c.relpartbound, c.oid), chr(39), 4)::timestamp AS "upperBound"
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE p.relname = ${table} AND n.nspname = current_schema()
  `;
}
