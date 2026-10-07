import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { ServerProcess } from '../../testing/server-process';
import { TEST_PIN_MASTER_KEY } from '../../testing/test-app-config';

/**
 * Настоящий `main.ts` в дочернем процессе: Ctrl+C и systemd останавливают
 * сервер аккуратно, через `app.close()`, а не мгновенным `process.exit`.
 * Логика остановки по отдельности — graceful-shutdown.spec.ts; здесь — что
 * main.ts её действительно подключает.
 *
 * NODE_ENV=development: в test уровень `log` выключен, а строки остановки
 * — единственный снаружи видимый признак того, что хуки отработали.
 */
describe('остановка сервера по сигналу', () => {
  let database: E2eDatabase;
  let workDir: string;
  let env: Record<string, string>;
  let server: ServerProcess | null = null;

  beforeAll(async () => {
    database = await createE2eDatabase('shutdown');
    workDir = await mkdtemp(join(tmpdir(), 'reflex-shutdown-'));
    env = {
      NODE_ENV: 'development',
      DATABASE_URL: database.databaseUrl,
      PIN_MASTER_KEY: TEST_PIN_MASTER_KEY,
      PHOTO_STORAGE_DIR: join(workDir, 'photos'),
      PASSAGE_PHOTOS_DIR: join(workDir, 'passage-photos'),
      DEVICE_WORKERS_ENABLED: 'false',
      DEV_HWID_FILE: join(workDir, 'no-hwid.json'),
    };
  }, 60_000);

  afterAll(async () => {
    await server?.kill();
    await database?.drop();
    await rm(workDir, { recursive: true, force: true });
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    it(`${signal}: хуки модулей отработали, выход с кодом 0`, async () => {
      server = await ServerProcess.start(env);
      const result = await server.signal(signal);
      const said = server.outputSinceStop;
      server = null;

      expect(said).toContain(`Получен ${signal}: остановка`);
      expect(said).toContain('Сервер остановлен');
      expect(result.exitCode).toBe(0);
    }, 90_000);
  }
});
