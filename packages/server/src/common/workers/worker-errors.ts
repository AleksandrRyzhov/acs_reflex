/**
 * Ошибки пула фоновых потоков (ADR-0050). Пул общий и о кодах `AppException` не
 * знает: в код для оператора их переводит модуль, поставивший задачу.
 */

/** Очередь полна: ждущих задач уже `maxQueued`. */
export class WorkerPoolBusyError extends Error {
  override readonly name = 'WorkerPoolBusyError';
  constructor() {
    super('Worker pool queue is full');
  }
}

/** Задачу отменили (`AbortSignal`): снята из очереди или поток остановлен. */
export class WorkerCanceledError extends Error {
  override readonly name = 'WorkerCanceledError';
  constructor() {
    super('Worker task was canceled');
  }
}

/** Процесс вышел за потолок памяти пула — эту задачу остановили, чтобы его не перезапустил systemd. */
export class WorkerMemoryError extends Error {
  override readonly name = 'WorkerMemoryError';
  constructor(readonly rssBytes: number, readonly ceilingBytes: number) {
    super(`Worker task stopped: process RSS ${rssBytes} exceeded the pool ceiling ${ceilingBytes}`);
  }
}

/** Задача бросила исключение в потоке; поток жив. Данных задачи в тексте нет. */
export class WorkerTaskError extends Error {
  override readonly name = 'WorkerTaskError';
  constructor(readonly task: string, readonly remoteName: string, remoteMessage: string) {
    super(`Worker task "${task}" failed: ${remoteName}: ${remoteMessage}`);
  }
}

/** Поток умер сам (вышел, упал) посреди задачи; пул запустит новый. */
export class WorkerCrashedError extends Error {
  override readonly name = 'WorkerCrashedError';
  constructor(readonly task: string, readonly exitCode: number) {
    super(`Worker thread running "${task}" exited with code ${exitCode}`);
  }
}

/** Пул остановлен (выключение сервера): задача не выполнится. */
export class WorkerPoolClosedError extends Error {
  override readonly name = 'WorkerPoolClosedError';
  constructor() {
    super('Worker pool is closed');
  }
}
