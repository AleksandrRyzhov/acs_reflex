import { z } from 'zod';
import { directoryNameSchema } from './common';

/**
 * Создание и изменение должности — одна схема на оба случая.
 * Изменение в справочниках — полная замена редактируемых полей (PUT),
 * а не частичное обновление.
 */
export const savePositionSchema = z.object({
  name: directoryNameSchema,
});

export type SavePositionDto = z.infer<typeof savePositionSchema>;

/** Должность в списке. */
export interface PositionItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}
