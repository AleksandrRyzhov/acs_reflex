import { describe, expect, test } from 'bun:test';
import type { AppConfigService } from '../../../config/app-config.service';
import { ClockTrust } from './clock-trust';

/**
 * Sources of trust (step 97). Only `state()`, which reads config and the
 * host probe; the operator's confirmation goes through the database —
 * device-clocks.e2e.spec.ts.
 */
function trust(config: Partial<Pick<AppConfigService, 'deviceClockTrust' | 'nodeEnv'>>, synchronized: boolean): ClockTrust {
  const fullConfig = { deviceClockTrust: 'auto', nodeEnv: 'production', ...config } as AppConfigService;
  const unused = null as never;
  return new ClockTrust(fullConfig, unused, unused, unused, unused, unused, {
    isSynchronized: () => synchronized,
    bootId: () => 'boot',
  });
}

describe('ClockTrust.state', () => {
  test('systemd синхронизировал часы — доверяем без оператора', () => {
    expect(trust({}, true).state()).toEqual({ trusted: true, source: 'systemd', canConfirm: false });
  });

  test('нет синхронизации и подтверждения — не доверяем, оператор может подтвердить', () => {
    expect(trust({}, false).state()).toEqual({ trusted: false, source: null, canConfirm: true });
  });

  test('режим разработки — доверяем', () => {
    expect(trust({ nodeEnv: 'development' }, false).state()).toEqual({
      trusted: true,
      source: 'development',
      canConfirm: false,
    });
  });

  test('DEVICE_CLOCK_TRUST задаёт ответ поверх признаков хоста', () => {
    expect(trust({ deviceClockTrust: 'trusted' }, false).state()).toEqual({ trusted: true, source: 'forced', canConfirm: false });
    expect(trust({ deviceClockTrust: 'never' }, true).state()).toEqual({ trusted: false, source: 'forced', canConfirm: false });
  });
});
