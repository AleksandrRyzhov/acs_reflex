import { z } from 'zod';

/** Идентификатор записи в пути запроса. Невалидный UUID — 400, а не 500 от Postgres. */
export const entityIdSchema = z.uuid('Некорректный идентификатор');

/** Название записи справочника. */
export const directoryNameSchema = z
  .string()
  .trim()
  .min(1, 'Укажите название')
  .max(100, 'Не длиннее 100 символов');
