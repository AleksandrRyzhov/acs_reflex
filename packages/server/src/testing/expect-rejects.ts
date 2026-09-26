import { expect } from 'bun:test';

/**
 * Проверяет, что асинхронный вызов бросает, и возвращает пойманную ошибку.
 *
 * Замена `await expect(async () => { ... }).toThrow()`: на Bun 1.4.2 под
 * Windows эта форма роняет процесс (`Segmentation fault`, «Bun has crashed»)
 * после нескольких отклонённых запросов Prisma в одном файле. Отдельный
 * файл при этом проходит, а в `bun run test` поток падает с «worker crashed:
 * exit code 3» или зависает, загружая ядро на 100%. Обычный try/catch
 * тот же сценарий проходит стабильно.
 *
 * `run` — функция, а не промис: `PrismaPromise` ленивый и без `await`
 * внутри колбэка запрос не отправится вовсе.
 */
export async function expectRejects(run: () => unknown): Promise<unknown> {
  let thrown = false;
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    thrown = true;
    caught = error;
  }
  expect(thrown).toBe(true);
  return caught;
}
