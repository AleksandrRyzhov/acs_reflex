import { z } from 'zod';

/** Выбранная зона — в URL: ссылка открывается сразу на ней, «назад» в браузере работает. */
export const territoriesSearchSchema = z.object({
  zone: z.union([z.coerce.number().int().positive(), z.literal('none')]).optional().catch(undefined),
});

export type TerritoriesSearch = z.infer<typeof territoriesSearchSchema>;
