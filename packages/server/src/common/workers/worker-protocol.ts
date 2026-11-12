import { parentPort } from 'node:worker_threads';

/**
 * Обмен основного потока с фоновым (ADR-0050). Задача — чистая функция «данные →
 * данные»: в поток уходит уже прочитанное из БД, обратно — результат. Буферы
 * результата (`transfer`) передаются без копии.
 */
export interface WorkerRequest {
  readonly id: number;
  readonly task: string;
  readonly payload: unknown;
}

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly error: { readonly name: string; readonly message: string } };

/** Результат задачи и буферы, которые уходят основному потоку передачей. */
export interface WorkerTaskResult<T = unknown> {
  readonly value: T;
  readonly transfer?: readonly ArrayBuffer[];
}

export type WorkerTask = (payload: never) => WorkerTaskResult | Promise<WorkerTaskResult>;

export type WorkerTaskTable = Readonly<Record<string, WorkerTask>>;

/**
 * Цикл потока: принимает задачи по одной и отвечает. Исключение задачи — ответ
 * `ok: false` с именем и текстом (без данных задачи), поток продолжает работать.
 * После задачи — сборка мусора: память отчёта не держится до следующей задачи,
 * и сторож памяти пула видит честную картину.
 */
export function serveTasks(tasks: WorkerTaskTable): void {
  const port = parentPort;
  if (!port) throw new Error('serveTasks must run inside a worker thread');
  port.on('message', async (request: WorkerRequest) => {
    let response: WorkerResponse;
    let transfer: ArrayBuffer[] = [];
    try {
      const task = tasks[request.task];
      if (!task) throw new Error(`Unknown worker task "${request.task}"`);
      const result = await task(request.payload as never);
      response = { id: request.id, ok: true, value: result.value };
      transfer = [...(result.transfer ?? [])];
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      const message = error instanceof Error ? error.message : String(error);
      response = { id: request.id, ok: false, error: { name, message } };
    }
    port.postMessage(response, transfer);
    Bun.gc(false);
  });
}
