import { z } from 'zod';

/**
 * Название организации.
 *
 * Хранится в БД и редактируется в интерфейсе, а не в лицензионном ключе:
 * название меняется при перепродаже и ребрендинге, и подписанное значение
 * потребовало бы нового ключа при каждом переименовании.
 */
export const organizationNameSchema = z
  .string()
  .trim()
  .max(200, 'Название слишком длинное');

export const updateOrganizationSchema = z.object({
  organization: organizationNameSchema,
});

export type UpdateOrganizationDto = z.infer<typeof updateOrganizationSchema>;
