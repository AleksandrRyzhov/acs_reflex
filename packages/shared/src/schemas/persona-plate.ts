import { z } from 'zod';
import { normalizePlateNumber } from '../personas/plate';

/** Не больше пяти автономеров на сотрудника — держит БД (slot 1..5 + unique), а не проверка в коде. */
export const PERSONA_PLATE_LIMIT = 5;

/**
 * Номер в том виде, как его ввёл оператор (обрезанный) — он хранится для
 * показа. Нормальную форму сервер получает той же `normalizePlateNumber`:
 * схема только гарантирует, что она существует.
 */
export const plateNumberSchema = z
  .string()
  .trim()
  .max(20)
  .refine(
    (value) => normalizePlateNumber(value) !== null,
    'Номер: цифры и буквы А, В, Е, К, М, Н, О, Р, С, Т, У, Х (или латиница)',
  );

export const assignPlateSchema = z.object({ number: plateNumberSchema });

export type AssignPlateDto = z.infer<typeof assignPlateSchema>;

export interface PersonaPlateInfo {
  id: string;
  /** Нормализованный номер — по нему уникальность и поиск. */
  number: string;
  /** Как ввёл оператор — для показа. */
  originalNumber: string;
  createdAt: string;
}
