import { describe, expect, it } from 'bun:test';
import { localAddressToward } from './sip-advertised-host';

describe('адрес станции к терминалу', () => {
  it('UDP connect на loopback не шлёт пакет и возвращает 127.0.0.1', async () => {
    expect(await localAddressToward('127.0.0.1', 9)).toBe('127.0.0.1');
  });

  it('неразборчивый адрес — null, без зависания', async () => {
    expect(await localAddressToward('256.256.256.256')).toBeNull();
  });
});
