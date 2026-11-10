import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../database/transaction.types';
import type { JournalTable } from '../events/events-partitions.catalog';

/** Партиция журнала из каталога Postgres. `lowerBound` — текст «ГГГГ-ММ-ДД ЧЧ:ММ:СС» из границы. */
export type EventsPartitionUsage = { name: string; lowerBound: string; bytes: bigint; reltuples: number };

/**
 * Размеры базы и журнала из каталога Postgres (шаг 233, ADR-0047, п. 20): ни
 * одной строки журнала не читается — `count(*)` по году событий на Pi шёл бы минуты.
 */
@Injectable()
export class StorageUsageRepository {
  /**
   * Время самого раннего события оперативного журнала — возраст системы для
   * прогноза (шаг 241). По индексу PK `(occurred_at, id)`: одна строка, не обход.
   */
  async firstEventAt(db: PrismaLike): Promise<Date | null> {
    const [row] = await db.$queryRaw<Array<{ occurredAt: Date }>>`
      SELECT occurred_at AS "occurredAt" FROM events ORDER BY occurred_at LIMIT 1
    `;
    return row?.occurredAt ?? null;
  }

  async databaseBytes(db: PrismaLike): Promise<bigint> {
    const [row] = await db.$queryRaw<Array<{ bytes: bigint }>>`SELECT pg_database_size(current_database())::bigint AS bytes`;
    return row?.bytes ?? 0n;
  }

  /**
   * Партиции таблицы журнала `table` — `events` или архива `events_archive` (шаг 235).
   * Родитель — по имени и `current_schema()`, а не через `regclass` (ловушка
   * ADR-0008, как `EventsPartitionService.listPartitions`).
   * Нижняя граница — 2-й фрагмент между кавычками в
   * «FOR VALUES FROM ('2026-09-01 00:00:00') TO ('2026-10-01 00:00:00')».
   */
  async partitions(db: PrismaLike, table: JournalTable): Promise<EventsPartitionUsage[]> {
    return db.$queryRaw<EventsPartitionUsage[]>`
      SELECT
        c.relname AS name,
        split_part(pg_get_expr(c.relpartbound, c.oid), chr(39), 2) AS "lowerBound",
        pg_total_relation_size(c.oid)::bigint AS bytes,
        c.reltuples::float8 AS reltuples
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = ${table} AND n.nspname = current_schema()
    `;
  }
}
