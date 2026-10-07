import type { PrismaLike } from '../../database/transaction.types';

/**
 * Ключи pg_advisory_xact_lock. Все в одном месте, чтобы числа не совпали:
 * одинаковый ключ у двух модулей молча выстроил бы их операции в одну очередь.
 * Новый ключ — новая строка здесь, со своим числом.
 */
export const ADVISORY_LOCKS = {
  /** Операции, меняющие структуру дерева подразделений (шаги 47, 49). */
  departmentsTree: 470_001,
  /** Создание группы доступа — выбор свободного `slot` (шаг 55). */
  accessGroupsCreate: 550_001,
  /** Файл фото по sha256: запись строки против удаления файла (шаг 68, ADR-0010). */
  photoFile: 680_001,
  /** Размещение дверей, зоны и состав групп — ADR-0026, п. 6. */
  accessLayout: 1_300_001,
} as const;

/** Берёт транзакционную блокировку; снимается сама при коммите или откате. */
export async function takeAdvisoryLock(db: PrismaLike, key: number): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${key}::bigint)`;
}

/**
 * Блокировка одного объекта внутри пространства `key` — форма
 * `pg_advisory_xact_lock(int, int)` с хэшем строки. С однокомандной формой
 * (bigint) Postgres их не смешивает. Совпадение хэшей двух разных объектов
 * лишь выстроит их в одну очередь — не ошибка.
 */
export async function takeAdvisoryLockFor(db: PrismaLike, key: number, object: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${key}::int, hashtext(${object}))`;
}
