import { z } from 'zod';

/** Открытый номер — в URL: ссылка из карточки учётной записи сразу открывает окно. */
export const intercomNumbersSearchSchema = z.object({
  open: z.uuid().optional().catch(undefined),
});

export type IntercomNumbersSearch = z.infer<typeof intercomNumbersSearchSchema>;
