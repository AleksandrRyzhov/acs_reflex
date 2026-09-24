import { PERSONA_PAGE_SIZES, personaSortSchema } from '@reflex/shared';
import { z } from 'zod';

/**
 * Параметры URL экрана /personas (шаг 60). Состояние списка живёт только
 * здесь — см. «Маршрут и состояние в URL» в задании шага.
 *
 * У каждого поля свой `.catch(undefined)`: испорченный параметр (мусор
 * в ссылке, устаревшее имя колонки сортировки) откатывает именно это поле
 * к значению по умолчанию, а не ломает всю страницу — соседние параметры
 * при этом остаются как были.
 */
export const personaSearchSchema = z.object({
  q: z.string().trim().min(1).optional().catch(undefined),
  page: z.coerce.number().int().min(1).optional().catch(undefined),
  pageSize: z.coerce
    .number()
    .int()
    .refine((value) => (PERSONA_PAGE_SIZES as readonly number[]).includes(value))
    .optional()
    .catch(undefined),
  sort: personaSortSchema.optional().catch(undefined),
  order: z.enum(['asc', 'desc']).optional().catch(undefined),
});

export type PersonaSearch = z.infer<typeof personaSearchSchema>;
