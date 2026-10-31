import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { addCatalogModel, SECOND_TEST_MODEL } from '../../../testing/catalog-model';
import { checkReportedModel, modelCheckRefusal, modelCheckState } from './device-model-check';

const DEVICE = { id: 'd1', name: 'Проходная', catalogModel: 'iflow.f-kd-3323pmc' };

describe('checkReportedModel (ADR-0046, п. 7)', () => {
  let removeSecond: () => void;
  beforeAll(() => {
    removeSecond = addCatalogModel();
  });
  afterAll(() => removeSecond());

  it('совпало с моделью устройства — ok', () => {
    expect(checkReportedModel(DEVICE, { model: 'F-KD-3323PMC' })).toBe('ok');
  });

  it('другая запись справочника — mismatch с этой записью', () => {
    expect(checkReportedModel(DEVICE, { model: 'TEST-2' })).toEqual({ mismatch: SECOND_TEST_MODEL });
  });

  it('модели нет в справочнике — notSupported', () => {
    expect(checkReportedModel(DEVICE, { model: 'DS-K1T671M' })).toBe('notSupported');
  });

  it('пустая модель — notSupported', () => {
    expect(checkReportedModel(DEVICE, { model: null })).toBe('notSupported');
    expect(checkReportedModel(DEVICE, { model: '  ' })).toBe('notSupported');
  });

  it('ключ, неизвестный выпуску, — ничего не ok', () => {
    const unknown = { ...DEVICE, catalogModel: 'vendor.newer-model' };
    expect(checkReportedModel(unknown, { model: 'F-KD-3323PMC' })).toEqual({ mismatch: expect.objectContaining({ key: 'iflow.f-kd-3323pmc' }) });
    expect(checkReportedModel(unknown, { model: 'DS-K1T671M' })).toBe('notSupported');
  });

  it('modelCheckState — для API: null, пока модель не прочитана', () => {
    expect(modelCheckState({ ...DEVICE, model: null })).toBeNull();
    expect(modelCheckState({ ...DEVICE, model: 'F-KD-3323PMC' })).toBe('ok');
    expect(modelCheckState({ ...DEVICE, model: 'TEST-2' })).toBe('mismatch');
    expect(modelCheckState({ ...DEVICE, model: 'DS-K1T671M' })).toBe('notSupported');
  });

  it('modelCheckRefusal — коды и параметры с deviceId', () => {
    expect(modelCheckRefusal(DEVICE, { model: 'F-KD-3323PMC' })).toBeNull();

    const notSupported = modelCheckRefusal(DEVICE, { model: 'DS-K1T671M' });
    expect(notSupported?.code).toBe('device.modelNotSupported');
    expect(notSupported?.params).toMatchObject({ deviceId: 'd1', model: 'DS-K1T671M' });

    const mismatch = modelCheckRefusal(DEVICE, { model: 'TEST-2' });
    expect(mismatch?.code).toBe('device.modelMismatch');
    expect(mismatch?.params).toMatchObject({ deviceId: 'd1', expected: 'iFlow F-KD-3323PMC', actual: 'iFlow TEST-2' });
  });
});
