import { Stack, Text } from '@mantine/core';
import {
  STORAGE_FILE_STORE_FIELDS,
  STORAGE_FILE_STORES,
  STORAGE_FORECAST_URGENT_DAYS,
  STORAGE_FORECAST_WARN_DAYS,
  UI_MESSAGES,
  forecastStorageFill,
  type StorageFileStore,
  type StorageFilesOverview,
  type StorageSettingsValues,
} from '@reflex/shared';
import { useFeatures } from '../../../hooks/useFeature';
import { visibleFileStores } from './storage-form';

const T = UI_MESSAGES.system.storage;

/**
 * Прогноз заполнения карты (шаг 243, ADR-0048, п. 12): на сколько хватит места
 * и что растёт. Считается той же функцией, что предупреждение сервера, — по
 * введённым срокам (`settings`), до «Сохранить». Цвет — только когда пора
 * действовать: меньше 30 дней оранжевым, меньше 7 — красным.
 */
export function ForecastBlock({
  files: filesOverview,
  freeBytes,
  settings,
  draft,
}: {
  /** Файлы и рост — `GET /storage/files` (шаг 244). */
  files: StorageFilesOverview;
  freeBytes: number;
  settings: StorageSettingsValues;
  /** Сроки в форме изменены: прогноз — «с новыми сроками». */
  draft: boolean;
}) {
  const { growth } = filesOverview;
  const features = useFeatures();
  const files = Object.fromEntries(STORAGE_FILE_STORES.map((store) => [store, filesOverview.files[store].bytes])) as Record<
    StorageFileStore,
    number
  >;
  const forecast = forecastStorageFill({ freeBytes, files, growth }, settings);
  const title = draft ? T.forecastTitleDraft : T.forecastTitle(Math.round(growth.observedDays));

  if (forecast.status === 'insufficientData') {
    return (
      <Stack gap={4}>
        <Text size="xs" c="dimmed">
          {title}
        </Text>
        <Text size="sm">{T.forecastWait(forecast.daysToWait)}</Text>
      </Stack>
    );
  }

  const { daysLeft } = forecast;
  const color =
    daysLeft === null ? undefined : daysLeft < STORAGE_FORECAST_URGENT_DAYS ? 'red' : daysLeft < STORAGE_FORECAST_WARN_DAYS ? 'orange' : undefined;
  const headline = daysLeft === null ? T.forecastLong : daysLeft === 0 ? T.forecastFull : T.forecastEnough(daysLeft);

  return (
    <Stack gap={6}>
      <Text size="xs" c="dimmed">
        {title}
      </Text>
      <Text size="lg" fw={500} c={color}>
        {headline}
      </Text>
      <Stack gap={2}>
        {/* Снимки звонящих при выключенной домофонии (ADR-0052) — без строки, даже если рост остался. */}
        {visibleFileStores(features).filter((store) => growth.files[store].bytesPerDay > 0).map((store) => (
          <Text key={store} size="sm" c="dimmed">
            {T.forecastFilesLine(
              store,
              growth.files[store].filesPerDay,
              growth.files[store].bytesPerDay,
              settings[STORAGE_FILE_STORE_FIELDS[store]] ?? 0,
              forecast.ceilings[store],
            )}
          </Text>
        ))}
        {growth.events.bytesPerDay > 0 && (
          <Text size="sm" c="dimmed">
            {T.forecastEventsLine(growth.events.rowsPerDay, growth.events.bytesPerDay)}
          </Text>
        )}
      </Stack>
    </Stack>
  );
}
