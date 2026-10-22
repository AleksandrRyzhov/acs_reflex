/**
 * Ожидание готовности Postgres при запуске сервера.
 *
 * После загрузки Pi (или `docker compose up`) Postgres ещё несколько секунд
 * поднимается: отказывает в соединении или отвечает `57P03` («the database
 * system is starting up»). Без ожидания первый же запрос в `onModuleInit`
 * ронял запуск сервера.
 */

/** Виды ошибок адаптера Prisma, после которых база может прийти в себя сама. */
const TRANSIENT_KINDS = new Set(['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections']);

/**
 * Коды Postgres, после которых имеет смысл повторить: класс 08 — сбой
 * соединения, 57P01–57P03 — сервер останавливается, перезапускается или
 * ещё запускается.
 */
function isTransientPgCode(code: string): boolean {
  return code.startsWith('08') || code === '57P01' || code === '57P02' || code === '57P03';
}

type AdapterErrorCause = { kind?: unknown; originalCode?: unknown; code?: unknown };

/** Причина из ошибки адаптера — и обёрнутой Prisma (`meta.driverAdapterError`), и голой. */
function adapterCause(error: unknown): AdapterErrorCause | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const wrapped = (error as { meta?: { driverAdapterError?: { cause?: AdapterErrorCause } } }).meta?.driverAdapterError;
  const cause = wrapped?.cause ?? (error as { cause?: unknown }).cause;
  return typeof cause === 'object' && cause !== null ? (cause as AdapterErrorCause) : undefined;
}

/** Сокетные ошибки драйвера, пока порт Postgres закрыт или соединение рвётся. */
const TRANSIENT_SOCKET_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT']);

/**
 * Ошибка из-за того, что база ещё не готова (а не из-за неверных настроек).
 *
 * Бывает обёрнутой Prisma, а бывает голой ошибкой pg: соединение, которое
 * Postgres оборвал при запуске, приходит как `Connection terminated
 * unexpectedly` без кода.
 */
export function isDatabaseStartingError(error: unknown): boolean {
  if (error instanceof Error && error.message.startsWith('Connection terminated')) return true;

  const raw = (error as { code?: unknown } | null)?.code;
  if (typeof raw === 'string' && (TRANSIENT_SOCKET_CODES.has(raw) || isTransientPgCode(raw))) return true;

  const cause = adapterCause(error);
  if (!cause) return false;
  if (typeof cause.kind === 'string' && TRANSIENT_KINDS.has(cause.kind)) return true;
  const code = typeof cause.originalCode === 'string' ? cause.originalCode : cause.code;
  return typeof code === 'string' && isTransientPgCode(code);
}

export interface WaitForDatabaseOptions {
  /** Проверочный запрос. */
  probe: () => Promise<unknown>;
  /** Сколько ждать в сумме, мс. */
  timeoutMs: number;
  /** Пауза между попытками, мс. */
  intervalMs: number;
  /** Вызывается один раз — на первой неудачной попытке. */
  onWaiting?: (error: unknown) => void;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/**
 * Повторяет `probe`, пока база не ответит. Ошибка, не похожая на «база ещё
 * запускается» (неверный пароль, нет базы), и истечение срока — выбрасываются.
 */
export async function waitForDatabase(options: WaitForDatabaseOptions): Promise<void> {
  const { probe, timeoutMs, intervalMs, onWaiting } = options;
  const sleep = options.sleep ?? Bun.sleep;
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;
  let warned = false;

  for (;;) {
    try {
      await probe();
      return;
    } catch (error) {
      if (!isDatabaseStartingError(error) || now() + intervalMs > deadline) throw error;
      if (!warned) {
        warned = true;
        onWaiting?.(error);
      }
      await sleep(intervalMs);
    }
  }
}
