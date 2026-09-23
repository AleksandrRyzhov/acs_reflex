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
} as const;

/** Берёт транзакционную блокировку; снимается сама при коммите или откате. */
export async function takeAdvisoryLock(db: PrismaLike, key: number): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${key}::bigint)`;
}
