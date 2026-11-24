import { describe, expect, test } from 'bun:test';
import { STORAGE_FILE_STORES, type StorageSettingsValues } from '@reflex/shared';
import { formValuesOf, toStorageDto, visibleFileStores } from './storage-form';

const SAVED: StorageSettingsValues = {
  passagePhotosRetentionDays: 90,
  intercomSnapshotsRetentionDays: 45,
  reportOriginalsRetentionDays: 365,
  eventsArchiveAfterMonths: 36,
};

describe('форма «Хранения»', () => {
  test('выключена — поля срока снимков нет, сохранение его не обнуляет', () => {
    expect(visibleFileStores({ intercom: false })).not.toContain('intercomSnapshots');
    expect(visibleFileStores({ intercom: false })).toEqual(['passagePhotos', 'reportOriginals']);

    // Оператор меняет только видимое поле — скрытый срок уходит на сервер прежним.
    const values = { ...formValuesOf(SAVED), passagePhotosRetentionDays: 120 };
    expect(toStorageDto(values)).toEqual({ ...SAVED, passagePhotosRetentionDays: 120 });
  });

  test('включена — все хранилища на экране', () => {
    expect(visibleFileStores({ intercom: true })).toEqual([...STORAGE_FILE_STORES]);
  });
});
