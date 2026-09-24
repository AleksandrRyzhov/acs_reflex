import type { ErrorCode } from '@reflex/shared';
import { useState } from 'react';
import { ApiError } from '../api/client';

/**
 * Ответ сервера «можно, но уточните» (шаг 62): ошибка с `confirmable: true`
 * означает, что тот же запрос пройдёт, если повторить его с флагом
 * подтверждения. Первый такой случай — `persona.fioExists`
 * (флаг `confirmDuplicateFio`). Следующий подобный код переиспользует этот
 * механизм, а не изобретает второй:
 *
 *   onError: (error, values) => {
 *     if (isConfirmableError(error, 'x.y')) { confirmation.ask(error, values); return; }
 *     ...
 *   }
 *   // в ConfirmModal: onConfirm={() => mutate({ ...confirmation.pending.values, <флаг>: true })}
 */
export function isConfirmableError(error: unknown, code: ErrorCode): error is ApiError {
  return error instanceof ApiError && error.code === code && error.confirmable;
}

/**
 * Состояние диалога подтверждения. Значения запоминаются в момент первой
 * отправки: повтор уходит с ними, а не с тем, что оператор успел поменять
 * в форме, пока висел диалог.
 */
export function useConfirmation<TValues>() {
  const [pending, setPending] = useState<{ error: ApiError; values: TValues } | null>(null);
  return {
    pending,
    ask: (error: ApiError, values: TValues) => setPending({ error, values }),
    clear: () => setPending(null),
  };
}
