import { serveTasks } from '../common/workers/worker-protocol';

/** Вход потока для тестов пула (`worker-pool.spec.ts`): задачи без смысла, с нужным поведением. */
const held: unknown[] = [];

serveTasks({
  echo: (payload: unknown) => ({ value: payload }),
  // Цикл занят на `ms` — как сборка PDF: поток не отвечает, пока не закончит.
  sleep: ({ ms }: { ms: number }) => {
    const until = performance.now() + ms;
    while (performance.now() < until);
    return { value: ms };
  },
  // Память растёт, пока поток не остановят.
  allocate: () => {
    for (;;) held.push(new Float64Array(1024 * 1024).fill(Math.random()));
  },
  throw: () => {
    throw new RangeError('test task failed');
  },
  exit: () => process.exit(3),
  bytes: ({ length }: { length: number }) => {
    const bytes = new Uint8Array(length).map((_, index) => index % 251);
    return { value: bytes, transfer: [bytes.buffer] };
  },
});
