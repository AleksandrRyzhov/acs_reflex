import { DEVICE_CATALOG, type DeviceCatalogModel } from '@reflex/shared';

/** Вторая модель справочника для тестов сверки (в справочнике пока одна). */
export const SECOND_TEST_MODEL: DeviceCatalogModel = {
  key: 'test.second-model',
  vendor: 'iflow',
  name: 'TEST-2',
  reportedModels: ['TEST-2'],
  driver: 'isapi',
  kind: 'faceTerminal',
  intercom: false,
  testedFirmware: [],
  profile: 'ADR-0011',
  addable: true,
};

/**
 * Подменяет справочник на время теста: добавляет запись, возвращает
 * функцию, которая её убирает (вызвать в `afterAll`/`finally`). Справочник —
 * константа выпуска, поэтому подмена — только здесь, в тестах.
 */
export function addCatalogModel(entry: DeviceCatalogModel = SECOND_TEST_MODEL): () => void {
  const catalog = DEVICE_CATALOG as DeviceCatalogModel[];
  catalog.push(entry);
  return () => {
    const index = catalog.indexOf(entry);
    if (index >= 0) catalog.splice(index, 1);
  };
}
