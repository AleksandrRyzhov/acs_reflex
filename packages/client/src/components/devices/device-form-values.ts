import type { UseFormReturnType } from '@mantine/form';
import type { DeviceSettingsReading, SaveDeviceConnectionDto, SaveDeviceDto } from '@reflex/shared';

/**
 * Параметры терминала (шаг 121) и кадры проходов (шаг 102) — как их прочитали
 * с терминала; `null` — поля у терминала нет.
 */
export type DeviceParameterValues = DeviceSettingsReading['values'];

/** Всё, что задаётся формой устройства: на сервере это три запроса к трём владельцам. */
export type DeviceFormValues = SaveDeviceDto & SaveDeviceConnectionDto & DeviceParameterValues;

export type DeviceFormApi = UseFormReturnType<DeviceFormValues>;
