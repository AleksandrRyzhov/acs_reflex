import { describe, expect, it } from 'bun:test';
import { isAppException } from '@reflex/shared';
import { DeviceAddressPolicy } from './device-address-policy';

const PRIVATE_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'];

describe('DeviceAddressPolicy', () => {
  const development = new DeviceAddressPolicy(PRIVATE_NETWORKS, { allowLoopback: true });
  const production = new DeviceAddressPolicy(PRIVATE_NETWORKS, { allowLoopback: false });

  it('адрес из частной сети разрешён', () => {
    expect(production.check('192.168.1.64')).toBe('allowed');
    expect(production.check('10.20.30.40')).toBe('allowed');
    expect(production.check('172.31.255.1')).toBe('allowed');
    expect(production.check('fd00::64')).toBe('allowed');
  });

  it('публичный адрес запрещён: сервер не должен ходить наружу по адресу из формы', () => {
    expect(production.check('8.8.8.8')).toBe('notAllowed');
    expect(production.check('172.32.0.1')).toBe('notAllowed');
    expect(production.check('2001:db8::1')).toBe('notAllowed');
  });

  it('имя узла — не IP: проверка сети по имени обходится сменой записи DNS', () => {
    expect(production.check('terminal.local')).toBe('notIp');
    expect(production.check('192.168.1.64:443')).toBe('notIp');
  });

  it('loopback — только вне production (фейковое устройство тестов)', () => {
    expect(development.check('127.0.0.1')).toBe('allowed');
    expect(development.check('::1')).toBe('allowed');
    expect(production.check('127.0.0.1')).toBe('notAllowed');
    expect(production.check('::1')).toBe('notAllowed');
  });

  it('свой список сетей заменяет умолчание, а не дополняет', () => {
    const narrow = new DeviceAddressPolicy(['192.168.10.0/24'], { allowLoopback: false });

    expect(narrow.check('192.168.10.5')).toBe('allowed');
    expect(narrow.check('192.168.11.5')).toBe('notAllowed');
    expect(narrow.check('10.0.0.1')).toBe('notAllowed');
  });

  it('assertAllowed бросает код с адресом и подсветкой поля host', () => {
    let caught: unknown;
    try {
      production.assertAllowed('8.8.8.8');
    } catch (error) {
      caught = error;
    }

    expect(isAppException(caught)).toBe(true);
    if (!isAppException(caught)) return;
    expect(caught.code).toBe('device.addressNotAllowed');
    expect(caught.params).toEqual({ host: '8.8.8.8' });
    expect(caught.fieldErrors?.host).toContain('8.8.8.8');
  });

  it('assertAllowed на имени узла — device.addressNotIp', () => {
    let caught: unknown;
    try {
      production.assertAllowed('terminal.local');
    } catch (error) {
      caught = error;
    }

    expect(isAppException(caught) && caught.code).toBe('device.addressNotIp');
  });

  it('assertAllowed на разрешённом адресе не бросает', () => {
    production.assertAllowed('192.168.1.64');
  });
});
