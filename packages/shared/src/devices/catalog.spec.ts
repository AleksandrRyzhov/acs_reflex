import { describe, expect, it } from 'bun:test';
import { UI_MESSAGES } from '../messages/ui';
import { addableCatalogModels, DEVICE_CATALOG, findCatalogModel, matchReportedModel } from './catalog';

describe('справочник устройств', () => {
  it('ключи записей уникальны', () => {
    const keys = DEVICE_CATALOG.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('сообщаемые модели не пересекаются между записями одного драйвера', () => {
    const seen = new Map<string, string>();
    for (const entry of DEVICE_CATALOG) {
      for (const model of entry.reportedModels) {
        const key = `${entry.driver}|${model}`;
        expect(seen.get(key), `${model}: ${entry.key}`).toBeUndefined();
        seen.set(key, entry.key);
      }
    }
  });

  it('F-KD-3323PMC в справочнике и её можно добавить', () => {
    const entry = findCatalogModel('iflow.f-kd-3323pmc');
    expect(entry?.driver).toBe('isapi');
    expect(addableCatalogModels().map((model) => model.key)).toContain('iflow.f-kd-3323pmc');
    expect(UI_MESSAGES.devices.catalogModelLabel(entry!)).toBe('iFlow F-KD-3323PMC');
  });

  it('findCatalogModel: неизвестный ключ — null', () => {
    expect(findCatalogModel('hikvision.ds-k1t671m')).toBeNull();
  });

  it('matchReportedModel: точное совпадение после trim', () => {
    expect(matchReportedModel('isapi', '  F-KD-3323PMC\n')?.key).toBe('iflow.f-kd-3323pmc');
    expect(matchReportedModel('isapi', 'F-KD-3323PMC-X')).toBeNull();
    expect(matchReportedModel('isapi', 'f-kd-3323pmc')).toBeNull();
  });

  it('matchReportedModel: модель чужого драйвера не совпадает', () => {
    expect(matchReportedModel('other' as never, 'F-KD-3323PMC')).toBeNull();
  });

  it('matchReportedModel: пустая строка — null', () => {
    expect(matchReportedModel('isapi', '')).toBeNull();
    expect(matchReportedModel('isapi', '   ')).toBeNull();
  });

  it('SpeedFace V5L в справочнике с драйвером zkteco', () => {
    const entry = findCatalogModel('zkteco.speedface-v5l');
    expect(entry?.driver).toBe('zkteco');
    expect(entry?.vendor).toBe('zkteco');
    expect(addableCatalogModels().map((model) => model.key)).toContain('zkteco.speedface-v5l');
    expect(UI_MESSAGES.devices.catalogModelLabel(entry!)).toBe('ZKTeco SpeedFace V5L');
  });
});
