/**
 * Один поток SSE на браузер (шаг 199, ADR-0036, п. 7).
 *
 * Ведущая вкладка (замок Web Locks) держит `EventSource` и пересылает всё,
 * что получила, остальным вкладкам через `BroadcastChannel`; каждая вкладка
 * сама перечитывает свои данные. Десять вкладок — одно соединение, одна
 * проверка прав на сервере и один догон после перезапуска.
 *
 * Закрылась ведущая — замок освобождается сам (и при падении вкладки), его
 * берёт следующая и подключается с последним id, который ей пересылали
 * (`?lastEventId=` — заголовок `EventSource` задать не даёт). Нет Web Locks или
 * `BroadcastChannel` — каждая вкладка держит свой поток, как раньше.
 */

/** Состояние соединения потока, видимое индикатору в шапке. */
export type SseStatus = 'connecting' | 'open' | 'reconnecting';

/** Что перечитать после переподключения: транзитные ключи (догон по id был) или всё (id не было). */
export type RecoveryScope = 'transient' | 'all';

/** Что вкладка делает с потоком — одинаково у ведущей и у ведомых. */
export interface StreamHandlers {
  /** Любой кадр, включая heartbeat, — для watchdog тишины (ADR-0007). */
  alive(): void;
  status(status: SseStatus): void;
  /** Кадр события: тип и сырая строка `data`. */
  frame(type: string, raw: string): void;
  /** Переподключились: перечитать пропущенное; `notifyUser` — показать «связь восстановлена». */
  recovered(scope: RecoveryScope, notifyUser: boolean): void;
  /** Администратор изменил права этого оператора: перечитать права и данные, сказать оператору. */
  permissionsChanged(): void;
}

/** Минимум `EventSource`, нужный ведущей, — тест подставляет свой. */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

interface ChannelLike {
  onmessage: ((event: MessageEvent<StreamMessage>) => void) | null;
  postMessage(message: StreamMessage): void;
  close(): void;
}

interface LocksLike {
  request(name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<unknown>;
}

export interface SharedStreamOptions {
  /** Канал и замок — на пользователя: после выхода и входа другим кадры прошлого не смешиваются. */
  readonly userId: string;
  readonly handlers: StreamHandlers;
  /** Типы событий, на которые подписывается ведущая (`ALL_EVENT_TYPES` без служебных). */
  readonly eventTypes: readonly string[];
  readonly open?: (url: string) => EventSourceLike;
  readonly locks?: LocksLike | null;
  readonly createChannel?: ((name: string) => ChannelLike) | null;
}

type StreamMessage =
  | { readonly kind: 'hello' }
  | { readonly kind: 'alive' }
  | { readonly kind: 'status'; readonly status: SseStatus }
  | { readonly kind: 'frame'; readonly type: string; readonly raw: string; readonly id: string | null }
  | { readonly kind: 'recovered'; readonly scope: RecoveryScope; readonly notifyUser: boolean }
  | { readonly kind: 'permissionsChanged' };

/** Пауза перед пересозданием закрытого браузером потока: удваивается до потолка, сбрасывается при открытии. */
const RECREATE_DELAY_MIN_MS = 1_000;
const RECREATE_DELAY_MAX_MS = 30_000;
const CLOSED = 2;

/** Подключает вкладку к потоку; возвращает отключение (выход, размонтирование). */
export function connectSharedStream(options: SharedStreamOptions): () => void {
  const open = options.open ?? ((url: string) => new EventSource(url, { withCredentials: true }));
  const locks = options.locks === undefined ? defaultLocks() : options.locks;
  const createChannel = options.createChannel === undefined ? defaultChannel() : options.createChannel;

  if (locks === null || createChannel === null) {
    return runLeader({ ...options, open, broadcast: () => undefined, startAfter: null, takeover: false }).stop;
  }

  const name = `rx-sse:${options.userId}`;
  const channel = createChannel(name);
  const abort = new AbortController();
  let leader: { stop: () => void; status: () => SseStatus } | null = null;
  let releaseLock: (() => void) | null = null;
  let disposed = false;
  // Последний id, который переслала ведущая, — с него продолжит эта вкладка, если примет поток.
  let lastEventId: string | null = null;
  let sawLeader = false;

  channel.onmessage = (event) => {
    const message = event.data;
    if (leader !== null) {
      // Новая вкладка спросила — ответить состоянием, чтобы её индикатор не ждал перемены.
      if (message.kind === 'hello') channel.postMessage({ kind: 'status', status: leader.status() });
      return;
    }
    if (message.kind === 'hello') return;
    sawLeader = true;
    applyMessage(message, options.handlers);
    if (message.kind === 'frame' && message.id !== null) lastEventId = message.id;
  };

  locks
    .request(name, { signal: abort.signal }, () => {
      if (disposed) return Promise.resolve();
      return new Promise<void>((release) => {
        releaseLock = release;
        leader = runLeader({
          ...options,
          open,
          broadcast: (message) => channel.postMessage(message),
          startAfter: lastEventId,
          // Поток был у другой вкладки: между её закрытием и нашим подключением могли пройти кадры.
          takeover: sawLeader,
        });
      });
    })
    // AbortError — вкладка ушла, не дождавшись замка; это не сбой.
    .catch(() => undefined);

  channel.postMessage({ kind: 'hello' });

  return () => {
    disposed = true;
    abort.abort();
    leader?.stop();
    leader = null;
    releaseLock?.();
    channel.close();
  };
}

function applyMessage(message: Exclude<StreamMessage, { kind: 'hello' }>, handlers: StreamHandlers): void {
  switch (message.kind) {
    case 'alive':
      handlers.alive();
      return;
    case 'status':
      handlers.status(message.status);
      return;
    case 'frame':
      handlers.alive();
      handlers.frame(message.type, message.raw);
      return;
    case 'recovered':
      handlers.recovered(message.scope, message.notifyUser);
      return;
    case 'permissionsChanged':
      handlers.permissionsChanged();
      return;
  }
}

/**
 * Ведущая: держит `EventSource` (переподключение, пересоздание закрытого
 * браузером потока) и всё, что получает, применяет у себя и пересылает.
 */
function runLeader(options: {
  readonly handlers: StreamHandlers;
  readonly eventTypes: readonly string[];
  readonly open: (url: string) => EventSourceLike;
  readonly broadcast: (message: StreamMessage) => void;
  readonly startAfter: string | null;
  readonly takeover: boolean;
}): { stop: () => void; status: () => SseStatus } {
  const { handlers, broadcast } = options;
  const emit = (message: Exclude<StreamMessage, { kind: 'hello' }>) => {
    applyMessage(message, handlers);
    broadcast(message);
  };

  let source: EventSourceLike;
  let status: SseStatus = 'connecting';
  let recreateTimer: ReturnType<typeof setTimeout> | null = null;
  let recreateDelayMs = RECREATE_DELAY_MIN_MS;
  let everConnected = false;
  let lastEventId = options.startAfter;
  // Что перечитать при следующем открытии: принятый поток — пропущенное за передачу, без сообщения оператору.
  let pending: { scope: RecoveryScope; notifyUser: boolean } | null = options.takeover
    ? { scope: lastEventId !== null ? 'transient' : 'all', notifyUser: false }
    : null;

  const setStatus = (next: SseStatus) => {
    status = next;
    emit({ kind: 'status', status: next });
  };

  const connect = () => {
    const url = lastEventId !== null ? `/api/sse?lastEventId=${encodeURIComponent(lastEventId)}` : '/api/sse';
    source = options.open(url);

    source.onopen = () => {
      const wasReconnecting = everConnected;
      everConnected = true;
      recreateDelayMs = RECREATE_DELAY_MIN_MS;
      emit({ kind: 'alive' });
      setStatus('open');
      // Авто-переподключение браузера — с Last-Event-ID: журнальное догонится,
      // транзитное (шаг 95) — нет, его ключи перечитываются.
      const recovery = pending ?? (wasReconnecting ? { scope: 'transient' as const, notifyUser: true } : null);
      pending = null;
      if (recovery) emit({ kind: 'recovered', ...recovery });
    };

    source.onerror = () => {
      // При жёсткой остановке сервера этот колбэк может не сработать вовсе
      // (ADR-0007) — тогда индикатор берёт на себя watchdog вкладки.
      if (everConnected) setStatus('reconnecting');
      // CLOSED — браузер сдался (ответ не-200) и сам больше не попробует.
      if (source.readyState === CLOSED && recreateTimer === null) {
        recreateTimer = setTimeout(() => {
          recreateTimer = null;
          // Новый поток — с последним id: без него пропущенное за обрыв не догнать, перечитывается всё.
          pending = { scope: lastEventId !== null ? 'transient' : 'all', notifyUser: true };
          connect();
        }, recreateDelayMs);
        recreateDelayMs = Math.min(recreateDelayMs * 2, RECREATE_DELAY_MAX_MS);
      }
    };

    source.addEventListener('sse.heartbeat', () => emit({ kind: 'alive' }));
    source.addEventListener('sse.resyncRequired', () => {
      emit({ kind: 'alive' });
      emit({ kind: 'recovered', scope: 'all', notifyUser: true });
    });
    // Личный кадр (ADR-0036): соединение не рвётся — сервер сменил фильтр потока
    // на месте, вкладкам остаётся перечитать права и данные.
    source.addEventListener('sse.permissionsChanged', () => {
      emit({ kind: 'alive' });
      emit({ kind: 'permissionsChanged' });
    });

    for (const type of options.eventTypes) {
      source.addEventListener(type, (event) => {
        // У транзитного кадра нет строки id: — браузер оставляет прежний.
        if (event.lastEventId) lastEventId = event.lastEventId;
        emit({ kind: 'frame', type, raw: event.data, id: event.lastEventId || null });
      });
    }
  };

  connect();

  return {
    stop: () => {
      if (recreateTimer !== null) clearTimeout(recreateTimer);
      source.close();
    },
    status: () => status,
  };
}

function defaultLocks(): LocksLike | null {
  return typeof navigator !== 'undefined' && 'locks' in navigator ? (navigator.locks as unknown as LocksLike) : null;
}

function defaultChannel(): ((name: string) => ChannelLike) | null {
  return typeof BroadcastChannel === 'undefined' ? null : (name) => new BroadcastChannel(name) as unknown as ChannelLike;
}
