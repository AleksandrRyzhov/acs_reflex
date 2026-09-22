import { ALL_EVENT_TYPES, SSE_WATCHDOG_TIMEOUT_MS, UI_MESSAGES } from '@reflex/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { useActivationStatus } from '../../hooks/useActivationStatus';
import { notify } from '../notify';
import { invalidationKeysFor } from './invalidation-map';

/** Состояние соединения потока, видимое индикатору в шапке. */
export type SseStatus = 'connecting' | 'open' | 'reconnecting';

const SseStatusContext = createContext<SseStatus>('connecting');

/** Состояние SSE-потока для индикатора в шапке (см. `root.tsx`). */
export function useSseStatus(): SseStatus {
  return useContext(SseStatusContext);
}

/** Как часто watchdog проверяет, не затянулась ли тишина — с запасом от таймаута, не на каждый тик. */
const WATCHDOG_CHECK_INTERVAL_MS = 5_000;

/**
 * Подключает интерфейс к общему потоку событий (`GET /api/sse`, шаги 38–40).
 *
 * Открывает поток только когда система готова и пользователь вошёл: до
 * логина `/api/sse` закрыт `SessionGuard`, и `EventSource` бесконечно
 * переподключался бы, стуча 401.
 *
 * На каждое известное событие — точечная инвалидация по карте
 * (`invalidation-map.ts`), на `sse.resyncRequired` — сброс всего кэша.
 * `setQueryData` здесь не используется никогда: серверную фильтрацию,
 * сортировку и пагинацию на клиенте не воспроизвести (см. CLAUDE.md).
 *
 * Watchdog тишины (ADR-0007): при жёсткой остановке сервера (падение
 * процесса, а не graceful shutdown) браузерный `EventSource` не замечает
 * обрыва TCP-соединения — `readyState` остаётся OPEN, `onerror` не
 * срабатывает часами. Поэтому статус `reconnecting` строится не только на
 * `onerror`, но и на отсутствии кадров (включая heartbeat) дольше порога.
 * `EventSource` при этом не закрывается и не пересоздаётся — это не своя
 * логика реконнекта (её задание писать не просит), а только логика
 * индикации: восстановление связи по-прежнему целиком на встроенном
 * реконнекте браузера.
 */
export function SseProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const activationStatus = useActivationStatus();
  const currentUser = useCurrentUser(activationStatus.data?.stage === 'ready');
  const isAuthenticated = currentUser.isSuccess;
  const shouldConnect = activationStatus.data?.stage === 'ready' && isAuthenticated;

  const [status, setStatus] = useState<SseStatus>('connecting');
  // Первое успешное открытие соединения — до него «нет связи» ожидаемо
  // (браузер ещё не пытался), показывать индикатор было бы шумом.
  const everConnectedRef = useRef(false);
  const lastFrameAtRef = useRef(0);

  useEffect(() => {
    if (!shouldConnect) {
      setStatus('connecting');
      everConnectedRef.current = false;
      return;
    }

    // Same-origin запрос (Vite проксирует /api, см. vite.config.ts) — браузер
    // отправил бы cookie сессии и без withCredentials, но credentials: 'include'
    // используется во всех остальных запросах к API (см. api/client.ts), и
    // withCredentials здесь делает это явным, а не полагается на умолчание.
    const source = new EventSource('/api/sse', { withCredentials: true });

    const markAlive = () => {
      lastFrameAtRef.current = Date.now();
    };

    source.onopen = () => {
      const wasReconnecting = everConnectedRef.current;
      everConnectedRef.current = true;
      markAlive();
      setStatus('open');
      if (wasReconnecting) {
        notify.info(UI_MESSAGES.sse.resynced);
      }
    };

    source.onerror = () => {
      // readyState CONNECTING означает, что EventSource уже сам
      // переподключается — именно это состояние показываем оператору.
      // При жёсткой остановке сервера этот колбэк может не сработать
      // вовсе (см. ADR-0007) — тогда индикатор берёт на себя watchdog ниже.
      if (everConnectedRef.current) {
        setStatus('reconnecting');
      }
    };

    source.addEventListener('sse.heartbeat', markAlive);

    source.addEventListener('sse.resyncRequired', () => {
      markAlive();
      void queryClient.invalidateQueries();
      notify.info(UI_MESSAGES.sse.resynced);
    });

    for (const type of ALL_EVENT_TYPES) {
      if (type === 'sse.resyncRequired' || type === 'sse.heartbeat') continue;

      source.addEventListener(type, () => {
        markAlive();
        for (const queryKey of invalidationKeysFor(type)) {
          void queryClient.invalidateQueries({ queryKey });
        }
      });
    }

    const watchdog = setInterval(() => {
      if (!everConnectedRef.current) return;
      if (Date.now() - lastFrameAtRef.current > SSE_WATCHDOG_TIMEOUT_MS) {
        setStatus('reconnecting');
      }
    }, WATCHDOG_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(watchdog);
      source.close();
    };
  }, [shouldConnect, queryClient]);

  return <SseStatusContext.Provider value={status}>{children}</SseStatusContext.Provider>;
}
