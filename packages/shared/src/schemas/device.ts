import { z } from 'zod';
import { directoryNameSchema } from './common';

/**
 * Создание и изменение устройства — одна схема на оба случая.
 * Изменение в справочниках — полная замена редактируемых полей (PUT),
 * а не частичное обновление.
 */
export const saveDeviceSchema = z.object({
  name: directoryNameSchema,
});

export type SaveDeviceDto = z.infer<typeof saveDeviceSchema>;

/** Устройство в списке/карточке. */
export interface DeviceItem {
  id: string;
  name: string;
  /** В скольких группах доступа используется устройство — объясняет, почему его нельзя удалить. */
  accessGroupCount: number;
  createdAt: string;
  updatedAt: string;
}
