/** Сигналы остановки: SIGTERM шлёт systemd, SIGINT — Ctrl+C в терминале разработчика. */
export const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT'] as const;
export type ShutdownSignal = (typeof SHUTDOWN_SIGNALS)[number];

/**
 * Сколько ждать аккуратной остановки, прежде чем выйти принудительно.
 *
 * Больше дедлайна работы с устройствами (8 с, DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS)
 * с запасом на outbox и отключение от БД, и меньше `TimeoutStopSec=30` в
 * reflex-server.service: зависшую остановку процесс заканчивает сам, со строкой
 * в журнале, а не молча от SIGKILL systemd.
 */
export const DEFAULT_SHUTDOWN_DEADLINE_MS = 20_000;

/** Код выхода по второму сигналу — как у процесса, убитого сигналом: 128 + номер. */
const FORCED_EXIT_CODE: Readonly<Record<ShutdownSignal, number>> = { SIGINT: 130, SIGTERM: 143 };

export interface GracefulShutdownOptions {
  /** Аккуратная остановка приложения — `app.close()`: хуки модулей, очереди устройств, БД. */
  readonly close: () => Promise<void>;
  readonly logger: { log(message: string): void; warn(message: string): void; error(message: string): void };
  readonly deadlineMs?: number;
  /** Подменяются в тестах; по умолчанию — `process`. */
  readonly onSignal?: (signal: ShutdownSignal, handler: () => void) => void;
  readonly exit?: (code: number) => void;
}

/**
 * Единственная точка остановки сервера по сигналу.
 *
 * - Первый сигнал — `close()`: Nest вызывает `onModuleDestroy`, работа с
 *   устройствами дописывает применённое, события доходят до БД, соединения
 *   закрываются. Затем выход с кодом 0.
 * - Повторный сигнал во время остановки — немедленный выход. Разработчик,
 *   нажавший Ctrl+C второй раз, ждать не хочет; это его осознанный выбор.
 * - Остановка дольше `deadlineMs` — принудительный выход с кодом 1 и строкой в
 *   журнале: зависший хук не должен держать процесс до SIGKILL.
 * - `close()` упал — выход с кодом 1: systemd увидит неуспех и перезапустит.
 *
 * Раньше Ctrl+C сразу вызывал `process.exit(0)`: хуки не запускались, и
 * прерванный раунд синхронизации не записывал применённое.
 */
export function installGracefulShutdown(options: GracefulShutdownOptions): void {
  const { close, logger } = options;
  const deadlineMs = options.deadlineMs ?? DEFAULT_SHUTDOWN_DEADLINE_MS;
  const onSignal = options.onSignal ?? ((signal, handler) => process.on(signal, handler));
  const exit = options.exit ?? ((code) => process.exit(code));

  let stopping = false;

  const stop = (signal: ShutdownSignal): void => {
    if (stopping) {
      logger.warn(`Повторный ${signal}: выход без ожидания остановки`);
      exit(FORCED_EXIT_CODE[signal]);
      return;
    }
    stopping = true;
    logger.log(`Получен ${signal}: остановка`);

    // unref: если остановка закончится раньше, таймер не держит процесс.
    const deadline = setTimeout(() => {
      logger.error(`Остановка не уложилась в ${deadlineMs} мс: выход принудительно`);
      exit(1);
    }, deadlineMs);
    deadline.unref();

    close().then(
      () => {
        clearTimeout(deadline);
        logger.log('Сервер остановлен');
        exit(0);
      },
      (error: unknown) => {
        clearTimeout(deadline);
        logger.error(`Ошибка при остановке: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        exit(1);
      },
    );
  };

  for (const signal of SHUTDOWN_SIGNALS) onSignal(signal, () => stop(signal));
}
