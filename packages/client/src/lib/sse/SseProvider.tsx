import { ALL_EVENT_TYPES, SSE_WATCHDOG_TIMEOUT_MS, UI_MESSAGES } from '@reflex/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { useActivationStatus } from '../../hooks/useActivationStatus';
import { queryKeys } from '../query-keys';
import { notify } from '../notify';
import { invalidationKeysFor, JOURNAL_TRIGGER_TYPES, TRANSIENT_INVALIDATION_KEYS } from './invalidation-map';

/** Состояние соединения потока, видимое индикатору в шапке. */
export type SseStatus = 'connecting' | 'open' | 'reconnecting';

const SseStatusContext = createContext<SseStatus>('connecting');

/** Состояние SSE-потока для индикатора в шапке (см. `root.tsx`). */
export function useSseStatus(): SseStatus {
  return useContext(SseStatusContext);
}

/** Как часто watchdog проверяет, не затянулась ли тишина — с запасом от таймаута, не на каждый тик. */
const WATCHDOG_CHECK_INTERVAL_MS = 5_000;

/** Пауза перед пересозданием закрытого браузером потока: удваивается до потолка, сбрасывается при открытии. */
const RECREATE_DELAY_MIN_MS = 1_000;
const RECREATE_DELAY_MAX_MS = 30_000;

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
 * Watchdog `EventSource` не закрывает и не пересоздаёт — это только
 * индикация.
 *
 * Пересоздание потока — только когда браузер сам сдался: на ответ не-200
 * (сервер лежит, прокси Vite/nginx отвечает 502) `EventSource` по
 * спецификации переходит в CLOSED и больше не переподключается. Без
 * пересоздания вкладка, открытая во время перезапуска сервера, глохла до
 * перезагрузки страницы. Новый `EventSource` не шлёт `Last-Event-ID`, поэтому
 * после такого переподключения перечитывается весь кэш, как на
 * `sse.resyncRequired`.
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
    let source: EventSource;
    let recreateTimer: ReturnType<typeof setTimeout> | null = null;
    let recreateDelayMs = RECREATE_DELAY_MIN_MS;

    const markAlive = () => {
      lastFrameAtRef.current = Date.now();
    };

    const connect = (recreated: boolean) => {
      source = new EventSource('/api/sse', { withCredentials: true });

      source.onopen = () => {
        const wasReconnecting = everConnectedRef.current;
        everConnectedRef.current = true;
        recreateDelayMs = RECREATE_DELAY_MIN_MS;
        markAlive();
        setStatus('open');
        if (recreated) {
          // Новый EventSource пришёл без Last-Event-ID: пропущенное за обрыв
          // не догонится ни журнальными событиями, ни транзитными.
          recreated = false;
          void queryClient.invalidateQueries();
          notify.info(UI_MESSAGES.sse.resynced);
        } else if (wasReconnecting) {
          // Журнальные события догонит Last-Event-ID, транзитные — нет (шаг 95):
          // пропущенный за время обрыва сигнал не придёт никогда.
          for (const queryKey of TRANSIENT_INVALIDATION_KEYS) {
            void queryClient.invalidateQueries({ queryKey });
          }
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
        // CLOSED — браузер сдался (ответ не-200) и сам больше не попробует.
        if (source.readyState === EventSource.CLOSED && recreateTimer === null) {
          recreateTimer = setTimeout(() => {
            recreateTimer = null;
            connect(true);
          }, recreateDelayMs);
          recreateDelayMs = Math.min(recreateDelayMs * 2, RECREATE_DELAY_MAX_MS);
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

          // Журнал помечается устаревшим на любое видимое в нём событие, но
          // refetchType: 'none' — не рефетчим открытую страницу тут же: при
          // прокрутке вниз это выглядело бы как назойливая автоподмена ленты
          // (задание шага 43). Кнопку «показать новые» строит сама страница
          // журнала отдельной подпиской на те же типы, см. routes/journal.tsx.
          if (JOURNAL_TRIGGER_TYPES.includes(type)) {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.journal.firstPage,
              refetchType: 'none',
            });
          }
        });
      }
    };

    connect(false);

    const watchdog = setInterval(() => {
      if (!everConnectedRef.current) return;
      if (Date.now() - lastFrameAtRef.current > SSE_WATCHDOG_TIMEOUT_MS) {
        setStatus('reconnecting');
      }
    }, WATCHDOG_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(watchdog);
      if (recreateTimer !== null) clearTimeout(recreateTimer);
      source.close();
    };
  }, [shouldConnect, queryClient]);

  return <SseStatusContext.Provider value={status}>{children}</SseStatusContext.Provider>;
}
