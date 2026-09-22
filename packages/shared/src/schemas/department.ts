import { z } from 'zod';
import { directoryNameSchema, entityIdSchema } from './common';

/** Создание подразделения — с указанием родителя (`null` — корень). */
export const createDepartmentSchema = z.object({
  name: directoryNameSchema,
  parentId: entityIdSchema.nullable(),
});

export type CreateDepartmentDto = z.infer<typeof createDepartmentSchema>;

/**
 * Переименование — без `parentId`: перемещение узла делает отдельный
 * эндпоинт со своими проверками циклов (шаг 49).
 */
export const renameDepartmentSchema = z.object({
  name: directoryNameSchema,
});

export type RenameDepartmentDto = z.infer<typeof renameDepartmentSchema>;

/** Перемещение узла: новый родитель (`null` — верхний уровень) и позиция среди его соседей. */
export const moveDepartmentSchema = z.object({
  parentId: entityIdSchema.nullable(),
  index: z.number().int().min(0),
});

export type MoveDepartmentDto = z.infer<typeof moveDepartmentSchema>;

/** Подразделение в плоском списке. */
export interface DepartmentItem {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  depth: number;
  sortOrder: number;
  /** Число прямых детей. Число сотрудников считает модуль персон (шаги 58, 60). */
  childCount: number;
  createdAt: string;
  updatedAt: string;
}
