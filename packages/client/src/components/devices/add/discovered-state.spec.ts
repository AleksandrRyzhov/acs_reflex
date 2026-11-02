import { describe, expect, test } from 'bun:test';
import type { DiscoveredDevice } from '@reflex/shared';
import { discoveredBlock, selectedDiscovered } from './discovered-state';

function found(overrides: Partial<DiscoveredDevice> = {}): DiscoveredDevice {
  return {
    driver: 'isapi',
    macAddress: '02:00:00:00:00:01',
    serialNumber: 'DEVFAKE000001',
    model: 'F-KD-3323PMC',
    catalogModel: 'iflow.f-kd-3323pmc',
    firmwareVersion: 'V4.48.40 build 260629',
    host: '192.168.0.64',
    mask: '255.255.255.0',
    gateway: '192.168.0.1',
    httpPort: 80,
    activated: true,
    addressAllowed: true,
    sameSubnet: true,
    inSystem: null,
    retired: null,
    ...overrides,
  };
}

describe('discoveredBlock', () => {
  test('новый терминал модели из справочника — выбрать можно', () => {
    expect(discoveredBlock(found())).toBeNull();
  });

  test('другая подсеть и «был в системе» выбор не запрещают', () => {
    expect(discoveredBlock(found({ sameSubnet: false, retired: { name: 'Склад', deletedAt: '2026-10-12T09:00:00Z' } }))).toBeNull();
  });

  test('не активирован — первая причина, даже если модели нет в справочнике', () => {
    expect(discoveredBlock(found({ activated: false, catalogModel: null }))).toBe('notActivated');
  });

  test('уже в системе', () => {
    expect(discoveredBlock(found({ inSystem: { deviceId: 'd1', name: 'Проходная' } }))).toBe('inSystem');
  });

  test('модели нет в справочнике — не поддерживается; модель не сообщена — только вручную', () => {
    expect(discoveredBlock(found({ model: 'DS-K1T671M', catalogModel: null }))).toBe('notSupported');
    expect(discoveredBlock(found({ model: null, catalogModel: null }))).toBe('modelUndetected');
  });

  test('адрес вне разрешённых сетей', () => {
    expect(discoveredBlock(found({ addressAllowed: false }))).toBe('notAllowed');
  });
});

describe('selectedDiscovered', () => {
  const list = [found(), found({ macAddress: '02:00:00:00:00:fe', activated: false })];

  test('выбранное в списке — оно', () => {
    expect(selectedDiscovered(list, '02:00:00:00:00:01')?.serialNumber).toBe('DEVFAKE000001');
  });

  test('пропало после нового поиска или его нельзя выбрать — ничего', () => {
    expect(selectedDiscovered(list, '02:00:00:00:00:99')).toBeNull();
    expect(selectedDiscovered(list, '02:00:00:00:00:fe')).toBeNull();
    expect(selectedDiscovered(list, null)).toBeNull();
  });
});
