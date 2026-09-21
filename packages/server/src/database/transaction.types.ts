import type { PrismaService } from './prisma.service';

/**
 * Клиент Prisma внутри транзакции.
 *
 * Тип выводится из сигнатуры $transaction, а не описывается вручную:
 * при обновлении Prisma он изменится автоматически.
 *
 * Сервисы, которые могут вызываться как самостоятельно, так и внутри
 * транзакции, принимают `PrismaService | TransactionClient`. Это
 * понадобится AuditWriter: запись события обязана попадать в ту же
 * транзакцию, что и бизнес-операция.
 */
export type TransactionClient = Parameters<Parameters<PrismaService['$transaction']>[0]>[0];

/** Клиент Prisma — обычный или транзакционный. */
export type PrismaLike = PrismaService | TransactionClient;
