import { describe, expect, it } from 'bun:test';
import { expectRejects } from '../testing/expect-rejects';
import { isDatabaseStartingError, waitForDatabase } from './database-readiness';

/** Ошибка так, как её отдаёт Prisma поверх адаптера pg. */
function prismaError(cause: Record<string, unknown>): Error {
  return Object.assign(new Error('Database error'), { meta: { driverAdapterError: { cause } } });
}

const startingUp = prismaError({ kind: 'postgres', originalCode: '57P03' });
const refused = prismaError({ kind: 'DatabaseNotReachable', host: '127.0.0.1', port: 5432 });
const wrongPassword = prismaError({ kind: 'AuthenticationFailed', originalCode: '28P01' });

/** Часы, которые двигает только `sleep`. */
function fakeClock() {
  let time = 0;
  return { now: () => time, sleep: async (ms: number) => void (time += ms) };
}

describe('isDatabaseStartingError', () => {
  it('база запускается или не принимает соединения — временно', () => {
    expect(isDatabaseStartingError(startingUp)).toBe(true);
    expect(isDatabaseStartingError(refused)).toBe(true);
    expect(isDatabaseStartingError(prismaError({ kind: 'postgres', originalCode: '08006' }))).toBe(true);
  });

  it('голые ошибки pg: обрыв соединения, отказ порта, код 57P03', () => {
    expect(isDatabaseStartingError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isDatabaseStartingError(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))).toBe(true);
    expect(isDatabaseStartingError(Object.assign(new Error('starting up'), { code: '57P03' }))).toBe(true);
    expect(isDatabaseStartingError(Object.assign(new Error('auth'), { code: '28P01' }))).toBe(false);
  });

  it('неверный пароль и прочие ошибки — не временно', () => {
    expect(isDatabaseStartingError(wrongPassword)).toBe(false);
    expect(isDatabaseStartingError(prismaError({ kind: 'postgres', originalCode: '42P01' }))).toBe(false);
    expect(isDatabaseStartingError(new Error('boom'))).toBe(false);
  });
});

describe('waitForDatabase', () => {
  it('повторяет, пока база запускается, и предупреждает один раз', async () => {
    const clock = fakeClock();
    const failures = [refused, startingUp, startingUp];
    let attempts = 0;
    let warnings = 0;

    await waitForDatabase({
      probe: async () => {
        attempts++;
        const failure = failures.shift();
        if (failure) throw failure;
      },
      timeoutMs: 10_000,
      intervalMs: 1_000,
      onWaiting: () => warnings++,
      ...clock,
    });

    expect(attempts).toBe(4);
    expect(warnings).toBe(1);
  });

  it('ошибку настроек выбрасывает сразу, без ожидания', async () => {
    const clock = fakeClock();
    let attempts = 0;

    const error = await expectRejects(() =>
      waitForDatabase({
        probe: async () => {
          attempts++;
          throw wrongPassword;
        },
        timeoutMs: 10_000,
        intervalMs: 1_000,
        ...clock,
      }),
    );

    expect(error).toBe(wrongPassword);
    expect(attempts).toBe(1);
    expect(clock.now()).toBe(0);
  });

  it('по истечении срока выбрасывает последнюю ошибку', async () => {
    const clock = fakeClock();
    let attempts = 0;

    const error = await expectRejects(() =>
      waitForDatabase({
        probe: async () => {
          attempts++;
          throw startingUp;
        },
        timeoutMs: 3_000,
        intervalMs: 1_000,
        ...clock,
      }),
    );

    expect(error).toBe(startingUp);
    expect(attempts).toBe(4);
  });
});
