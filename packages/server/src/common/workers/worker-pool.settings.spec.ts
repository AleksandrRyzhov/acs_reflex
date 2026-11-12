import { describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MEMORY_PROFILES } from '../memory-profile/memory-profile';
import { BACKGROUND_WORKER_ENTRY, workerPoolSettingsFor, workerThreadsFor } from './worker-pool.settings';

describe('Настройки пула фоновых потоков (ADR-0050)', () => {
  it('потоков не больше ядер − 1, не меньше 1', () => {
    expect(workerThreadsFor(MEMORY_PROFILES.large, 1)).toBe(1);
    expect(workerThreadsFor(MEMORY_PROFILES.large, 2)).toBe(1);
    expect(workerThreadsFor(MEMORY_PROFILES.large, 8)).toBe(2);
    expect(workerThreadsFor(MEMORY_PROFILES.small, 8)).toBe(1);
  });

  it('потолок памяти — из профиля, вход потока существует', () => {
    const settings = workerPoolSettingsFor(MEMORY_PROFILES.small, 4);
    expect(settings.memoryCeilingBytes).toBe(400 * 1024 * 1024);
    expect(settings.threads).toBe(1);
    expect(existsSync(fileURLToPath(BACKGROUND_WORKER_ENTRY))).toBe(true);
  });
});
