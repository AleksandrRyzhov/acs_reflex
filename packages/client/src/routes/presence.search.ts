import { entityIdSchema } from '@reflex/shared';
import { z } from 'zod';

/**
 * Табло «Кто на объекте» (шаг 146): выбранная зона и подразделения — в URL.
 * Зона фильтрует на клиенте (счётчики плашек остаются по всем зонам),
 * подразделения уходят в запрос. Испорченное значение отбрасывается целиком.
 */
export const presenceSearchSchema = z.object({
  zone: z.coerce.number().int().positive().optional().catch(undefined),
  // Список id через запятую — как у отчётов.
  department: z
    .string()
    .refine((value) => value.split(',').every((id) => entityIdSchema.safeParse(id).success))
    .optional()
    .catch(undefined),
});

export type PresenceSearch = z.infer<typeof presenceSearchSchema>;

export function splitDepartments(search: PresenceSearch): string[] {
  return search.department ? search.department.split(',') : [];
}
