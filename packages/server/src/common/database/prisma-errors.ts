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
      readonly originalCode?: string;
      readonly originalMessage?: string;
      readonly constraint?: {
        readonly index?: string;
      };
    };
  };
}

/** SQLSTATE `check_violation`: и CHECK, и строка без подходящей партиции. */
const CHECK_VIOLATION_SQLSTATE = '23514';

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

/**
 * Строка журнала `events` без партиции на свою дату (ADR-0008): часы сервера
 * ушли в месяц, которого нет, — обычно назад, после ручной правки времени.
 * Проверка запаса партиций создаёт месяц в течение минуты; до того запись
 * отказывает. Код Postgres общий с CHECK — отличает текст ошибки.
 */
export function isMissingEventsPartition(error: unknown): boolean {
  if (!isKnownRequestError(error)) return false;
  const cause = (error.meta as DriverAdapterErrorMeta | undefined)?.driverAdapterError?.cause;
  return (
    cause?.originalCode === CHECK_VIOLATION_SQLSTATE &&
    (cause.originalMessage ?? '').startsWith('no partition of relation "events"')
  );
}

/**
 * Строка журнала без партиции на свою дату — в `events` **или** в архиве
 * `events_archive` (шаг 234, ADR-0047, п. 13). Приём событий терминала по ней
 * перечитывает границу архива и повторяет вставку: перенос месяца мог пройти
 * между чтением границы и вставкой.
 */
export function isMissingJournalPartition(error: unknown): boolean {
  if (!isKnownRequestError(error)) return false;
  const cause = (error.meta as DriverAdapterErrorMeta | undefined)?.driverAdapterError?.cause;
  const message = cause?.originalMessage ?? '';
  return (
    cause?.originalCode === CHECK_VIOLATION_SQLSTATE &&
    (message.startsWith('no partition of relation "events"') || message.startsWith('no partition of relation "events_archive"'))
  );
}

/** SQLSTATE `query_canceled`: в том числе по `statement_timeout`. */
const QUERY_CANCELED_SQLSTATE = '57014';

/** Запрос отменён Postgres — по `statement_timeout` отчёта (ADR-0029, п. 5). */
export function isQueryCanceled(error: unknown): boolean {
  if (!isKnownRequestError(error)) return false;
  return (error.meta as DriverAdapterErrorMeta | undefined)?.driverAdapterError?.cause?.originalCode === QUERY_CANCELED_SQLSTATE;
}

/** SQLSTATE `lock_not_available`: блокировка не взята за `lock_timeout`. */
const LOCK_NOT_AVAILABLE_SQLSTATE = '55P03';

/**
 * Блокировка не взята за `lock_timeout` (шаг 235, ADR-0047, п. 10): перенос месяца
 * журнала уступает длинному запросу отчёта и повторяет попытку позже.
 */
export function isLockTimeout(error: unknown): boolean {
  if (!isKnownRequestError(error)) return false;
  return (error.meta as DriverAdapterErrorMeta | undefined)?.driverAdapterError?.cause?.originalCode === LOCK_NOT_AVAILABLE_SQLSTATE;
}

function isKnownRequestError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError;
}
