import { UI_MESSAGES } from '@reflex/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';

/**
 * Дольше сервер не отвечает никогда: занятый терминал ждёт ≤ 5 с, очередь ≤ 5 с,
 * само снятие ≤ 20 с (ADR-0043). Сверх этого — запас; потом браузер сам
 * обрывает запрос, и окно не крутится вечно.
 */
const SERVER_DEADLINE_MS = 35_000;
const TICK_MS = 250;

/** Почему снятие не удалось; `retryInSeconds` — терминал ещё занят (отсчёт до повтора). */
export interface CaptureFailure {
  message: string;
  retryInSeconds: number | null;
}

/**
 * Снятие терминалом (шаги 124, 219): отмена, обратный отсчёт, свой предел.
 *
 * - `stop()` и уход из окна обрывают запрос — сервер по обрыву сразу перестаёт
 *   ждать терминал. Отмена — не ошибка: ничего не показывается.
 * - Ошибка — в `failure` (показывает само окно), а не всплывающим уведомлением.
 *   `device.captureBusy` — с отсчётом до повтора.
 */
export function useTerminalCapture<T>(
  run: (deviceId: string, signal: AbortSignal) => Promise<T>,
  options: { onSuccess?: (value: T) => void } = {},
) {
  const controller = useRef<AbortController | null>(null);
  /** Сигнал текущего снятия: исход прежнего, оборванного, ничего не меняет. */
  const active = useRef<AbortSignal | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [failure, setFailure] = useState<{ message: string; retryAt: number | null } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Последний снимок живёт и после «Остановить»: повторное снятие не стирает прежнее фото.
  const [data, setData] = useState<T | undefined>(undefined);

  const mutation = useMutation({
    mutationFn: ({ deviceId, signal }: { deviceId: string; signal: AbortSignal }) => run(deviceId, signal),
    onSuccess: (value, { signal }) => {
      if (signal !== active.current) return;
      setData(value);
      options.onSuccess?.(value);
    },
    // Свой onError: общий обработчик не покажет уведомление (lib/query-client).
    onError: (error, { signal }) => {
      if (signal !== active.current) return;
      if (signal.aborted) {
        // Оборвал свой предел браузера — сервер молчит; оборвал оператор — не ошибка.
        const timedOut = signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError';
        if (timedOut) setFailure({ message: UI_MESSAGES.terminalCapture.serverTimeout, retryAt: null });
        return;
      }
      if (error instanceof ApiError) {
        const seconds = error.code === 'device.captureBusy' ? Number(error.params?.seconds) : NaN;
        setFailure({ message: error.message, retryAt: Number.isFinite(seconds) ? Date.now() + seconds * 1000 : null });
        return;
      }
      setFailure({ message: UI_MESSAGES.common.noConnection, retryAt: null });
    },
    onSettled: (_data, _error, { signal }) => {
      if (signal === active.current) setStartedAt(null);
    },
  });

  const retryAt = failure?.retryAt ?? null;
  const ticking = startedAt !== null || (retryAt !== null && retryAt > now);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [ticking]);

  // Окно закрыли или ушли со страницы — снятие обрывается.
  useEffect(() => () => controller.current?.abort(), []);

  function start(deviceId: string): void {
    controller.current?.abort();
    const own = new AbortController();
    controller.current = own;
    setFailure(null);
    const at = Date.now();
    setStartedAt(at);
    setNow(at);
    const signal = AbortSignal.any([own.signal, AbortSignal.timeout(SERVER_DEADLINE_MS)]);
    active.current = signal;
    mutation.mutate({ deviceId, signal });
  }

  function stop(): void {
    controller.current?.abort();
    controller.current = null;
    active.current = null;
    setStartedAt(null);
    mutation.reset();
  }

  const retryInSeconds = retryAt !== null && retryAt > now ? Math.ceil((retryAt - now) / 1000) : null;
  return {
    start,
    stop,
    pending: mutation.isPending,
    data,
    /** Сколько идёт снятие — для отсчёта окна терминала. */
    elapsedMs: startedAt === null ? 0 : Math.max(0, now - startedAt),
    failure: shownFailure(failure, retryInSeconds),
  };
}

/**
 * Занятый терминал — живой отсчёт вместо застывшего числа из ответа сервера;
 * терминал освободился — ошибки больше нет. Остальное — как пришло.
 */
function shownFailure(
  failure: { message: string; retryAt: number | null } | null,
  retryInSeconds: number | null,
): CaptureFailure | null {
  if (failure === null) return null;
  if (failure.retryAt === null) return { message: failure.message, retryInSeconds: null };
  if (retryInSeconds === null) return null;
  return { message: UI_MESSAGES.terminalCapture.busyWait(retryInSeconds), retryInSeconds };
}
