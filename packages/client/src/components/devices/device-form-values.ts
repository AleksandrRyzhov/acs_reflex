import type { UseFormReturnType } from '@mantine/form';
import type { DeviceSettingsReading, SaveDeviceConnectionDto, SaveDeviceDto } from '@reflex/shared';

/**
 * Параметры терминала (шаг 121) и кадры проходов (шаг 102) — как их прочитали
 * с терминала; `null` — поля у терминала нет.
 */
export type DeviceParameterValues = DeviceSettingsReading['values'];

/**
 * Всё, что задаётся формой устройства: на сервере это три запроса к трём владельцам.
 * Модель (`catalogModel`) — только при создании: потом она не меняется.
 */
export type DeviceFormValues = SaveDeviceDto & { catalogModel: string } & SaveDeviceConnectionDto & DeviceParameterValues;

export type DeviceFormApi = UseFormReturnType<DeviceFormValues>;
