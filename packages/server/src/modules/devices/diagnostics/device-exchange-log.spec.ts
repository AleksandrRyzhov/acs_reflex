import { describe, expect, test } from 'bun:test';
import { DEVICE_EXCHANGE_ERRORS_KEPT, DEVICE_EXCHANGE_TIMINGS_KEPT } from '@reflex/shared';
import { IsapiError, type IsapiErrorKind } from '../isapi/isapi-errors';
import { DeviceExchangeLog } from './device-exchange-log';

const ok = (ms: number) => ({ method: 'GET' as const, path: '/ISAPI/System/deviceInfo', ms, error: null });

function failed(kind: IsapiErrorKind, ms = 5) {
  const error = new IsapiError({
    kind,
    errorClass: kind === 'status' ? 'data' : 'transient',
    method: 'PUT',
    path: '/ISAPI/AccessControl/UserInfo/SetUp',
    httpStatus: kind === 'status' ? 400 : undefined,
    subStatusCode: kind === 'status' ? 'badJsonContent' : undefined,
  });
  return { method: 'PUT' as const, path: '/ISAPI/AccessControl/UserInfo/SetUp', ms, error };
}

describe('журнал обменов устройства (шаг 125)', () => {
  test('время ответа: последнее, среднее и наибольшее по ответам', () => {
    const log = new DeviceExchangeLog();
    log.record('d', ok(10), 1_000);
    log.record('d', ok(30), 2_000);
    expect(log.statsOf('d')).toEqual({
      answered: 2,
      failed: 0,
      lastAt: new Date(2_000).toISOString(),
      lastMs: 30,
      avgMs: 20,
      maxMs: 30,
    });
  });

  test('отказ терминала — ответ (время считается) и ошибка; таймаут — только ошибка', () => {
    const log = new DeviceExchangeLog();
    log.record('d', failed('status', 40), 1_000);
    log.record('d', failed('timeout', 10_000), 2_000);
    const stats = log.statsOf('d');
    expect(stats).toMatchObject({ answered: 1, failed: 2, lastMs: 40, maxMs: 40 });
    expect(log.errorsOf('d')).toEqual([
      {
        at: new Date(2_000).toISOString(),
        method: 'PUT',
        path: '/ISAPI/AccessControl/UserInfo/SetUp',
        kind: 'timeout',
        errorClass: 'transient',
        httpStatus: null,
        subStatusCode: null,
        ms: 10_000,
      },
      {
        at: new Date(1_000).toISOString(),
        method: 'PUT',
        path: '/ISAPI/AccessControl/UserInfo/SetUp',
        kind: 'status',
        errorClass: 'data',
        httpStatus: 400,
        subStatusCode: 'badJsonContent',
        ms: 40,
      },
    ]);
  });

  test('не ошибки терминала не пишутся: обрыв сервером (aborted) и остановка после отказа пароля', () => {
    const log = new DeviceExchangeLog();
    log.record('d', failed('aborted'));
    log.record('d', failed('authStopped'));
    expect(log.statsOf('d')).toMatchObject({ answered: 0, failed: 0 });
    expect(log.errorsOf('d')).toEqual([]);
  });

  test('кольца ограничены: последние ошибки и последние замеры', () => {
    const log = new DeviceExchangeLog();
    for (let i = 0; i < DEVICE_EXCHANGE_ERRORS_KEPT + 5; i++) log.record('d', failed('network', i));
    const errors = log.errorsOf('d');
    expect(errors).toHaveLength(DEVICE_EXCHANGE_ERRORS_KEPT);
    expect(errors[0]!.ms).toBe(DEVICE_EXCHANGE_ERRORS_KEPT + 4);
    expect(log.statsOf('d').failed).toBe(DEVICE_EXCHANGE_ERRORS_KEPT + 5);

    for (let i = 0; i < DEVICE_EXCHANGE_TIMINGS_KEPT; i++) log.record('d', ok(1_000));
    for (let i = 0; i < DEVICE_EXCHANGE_TIMINGS_KEPT; i++) log.record('d', ok(10));
    // The slow ones are pushed out of the ring.
    expect(log.statsOf('d')).toMatchObject({ avgMs: 10, maxMs: 10, answered: 2 * DEVICE_EXCHANGE_TIMINGS_KEPT });
  });

  test('устройства раздельно; убранное забывается', () => {
    const log = new DeviceExchangeLog();
    log.observerOf('a')(ok(5));
    log.observerOf('b')(failed('network'));
    expect(log.statsOf('a').answered).toBe(1);
    expect(log.errorsOf('a')).toEqual([]);
    log.retainOnly(new Set(['a']));
    expect(log.statsOf('b')).toMatchObject({ answered: 0, failed: 0, lastAt: null, avgMs: null });
  });
});
