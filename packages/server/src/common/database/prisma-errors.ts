import { Prisma } from '../../../generated/prisma/client';

const UNIQUE_VIOLATION = 'P2002';
const FOREIGN_KEY_VIOLATION = 'P2003';

/**
 * Форма `error.meta` у Prisma 7 с адаптером `@prisma/adapter-pg`.
 *
 * Не совпадает с классическим клиентом: там `meta.target` — массив имён
 * колонок. Здесь адаптер прокидывает сырую ошибку `pg` целиком в
 * `meta.driverAdapterError.cause`, а имя нарушенного ограничения (индекса
 * или внешнего ключа) лежит в `constraint.index` — и для обычного
 * уникального индекса, и для частичного (`WHERE ...`), и для `RESTRICT`
 * по внешнему ключу. Установлено экспериментально в prisma-errors.spec.ts
 * (см. три сценария там же) — Prisma это нигде не документирует.
 */
interface DriverAdapterErrorMeta {
  readonly driverAdapterError?: {
    readonly cause?: {
      readonly constraint?: {
        readonly index?: string;
      };
    };
  };
}

/** P2002 — нарушение уникального ограничения (обычного или частичного индекса). */
export function isUniqueViolation(error: unknown): boolean {
  return isKnownRequestError(error) && error.code === UNIQUE_VIOLATION;
}

/** P2003 — нарушение внешнего ключа (в проекте всегда RESTRICT). */
export function isForeignKeyViolation(error: unknown): boolean {
  return isKnownRequestError(error) && error.code === FOREIGN_KEY_VIOLATION;
}

/**
 * Имя нарушенного ограничения — индекса или внешнего ключа.
 *
 * `undefined`, если ошибка не относится к нарушению ограничения или
 * адаптер не сообщил constraint.index (наблюдений такого в разведке
 * не было, но форма не документирована Prisma и может измениться).
 */
export function violatedConstraint(error: unknown): string | undefined {
  if (!isKnownRequestError(error)) return undefined;
  const meta = error.meta as DriverAdapterErrorMeta | undefined;
  return meta?.driverAdapterError?.cause?.constraint?.index;
}

function isKnownRequestError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError;
}
