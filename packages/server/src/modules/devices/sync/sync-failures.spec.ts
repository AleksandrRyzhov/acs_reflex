import { describe, expect, it } from 'bun:test';
import type { PersonaFailure } from './device-sync.repository';
import { DEFAULT_SYNC_EXECUTOR_SETTINGS, nextFaceRetryMs, previousFaceRetries } from './sync-failures';

const settings = { ...DEFAULT_SYNC_EXECUTOR_SETTINGS, faceRetryInitialMs: 30_000, faceRetryMaxMs: 3_600_000 };

describe('nextFaceRetryMs', () => {
  it('первый отказ — начальная пауза, дальше вдвое больше прошлой', () => {
    expect(nextFaceRetryMs(undefined, settings)).toBe(30_000);
    expect(nextFaceRetryMs(30_000, settings)).toBe(60_000);
    expect(nextFaceRetryMs(60_000, settings)).toBe(120_000);
  });

  it('не выше предела, и предел не растёт', () => {
    expect(nextFaceRetryMs(1_920_000, settings)).toBe(3_600_000);
    expect(nextFaceRetryMs(3_600_000, settings)).toBe(3_600_000);
  });

  it('восстановленная пауза короче настоящей (запись пачки позже отказа) — берётся её ступень ряда', () => {
    expect(nextFaceRetryMs(29_100, settings)).toBe(60_000);
    expect(nextFaceRetryMs(55_000, settings)).toBe(120_000);
    expect(nextFaceRetryMs(0, settings)).toBe(60_000);
  });
});

describe('previousFaceRetries', () => {
  const failure = (personaId: string, errorCode: string, retryAt: Date | null): PersonaFailure => ({
    personaId,
    errorClass: 'conflict',
    errorInputHash: 'hash',
    retryAt,
    errorCode,
    updatedAt: new Date(1_000_000),
  });

  it('только ошибки повтора лица, пауза — retry_at минус момент записи', () => {
    const result = previousFaceRetries([
      failure('a', 'device.faceRetrying', new Date(1_060_000)),
      failure('b', 'device.personRejected', new Date(1_030_000)),
      failure('c', 'device.faceRetrying', null),
    ]);
    expect([...result]).toEqual([['a', 60_000]]);
  });
});
