import { AppException } from '@reflex/shared';
import { isUniqueViolation, violatedConstraint } from '../../common/database/prisma-errors';
import { firstFreeSlot } from '../../common/slots/first-free-slot';

/**
 * Общие куски выдачи карт (шаг 65) и автономеров (шаг 66) — то, что у них
 * совпадало дословно. Намеренно не «сервис идентификаторов»: у пин-кода
 * (один, шифруется) и фото (файл) логика другая, а порядок проверок,
 * тексты ошибок и события каждый сервис держит у себя.
 */

/** Свободный slot или ошибка лимита `limitCode` с `{ max }`. */
export function freeSlotOrThrow(
  taken: ReadonlyArray<{ slot: number }>,
  max: number,
  limitCode: 'persona.cardLimit' | 'persona.plateLimit',
): number {
  const slot = firstFreeSlot(
    taken.map((row) => row.slot),
    max,
  );
  if (slot === null) throw new AppException(limitCode, { max });
  return slot;
}

/**
 * Выполняет выдачу, а если она упала на уникальном индексе номера
 * `numberIndex` (номер выдали другому между проверкой и вставкой) — зовёт
 * `recheckOwner` уже после отката транзакции: владелец перечитывается
 * заново, чтобы его id попал в ошибку и в ветке с гонкой (сценарий
 * приёмки №2). Не нашёл владельца — всплывает исходная ошибка.
 *
 * Нарушение (personaId, slot) под блокировкой сотрудника невозможно —
 * его не маскируем, пусть будет 500.
 */
export async function withOwnerRecheck<T>(
  numberIndex: string,
  operation: () => Promise<T>,
  recheckOwner: (cause: unknown) => Promise<void>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error) && violatedConstraint(error) === numberIndex) await recheckOwner(error);
    throw error;
  }
}
