import { z } from 'zod';

/** Не больше пяти карт на сотрудника — держит БД (slot 1..5 + unique), а не проверка в коде. */
export const PERSONA_CARD_LIMIT = 5;

/**
 * Номер карты в том виде, в каком его отдаёт считыватель: только цифры.
 * Убираются лишь пробелы (оператор вводит «0012 345 678» группами).
 * Ведущие нули значимы — для терминала `0012345678` и `12345678` разные карты,
 * поэтому номер остаётся строкой и не приводится к числу.
 */
export function normalizeCardNumber(raw: string): string {
  return raw.replace(/\s+/g, '');
}

export const cardNumberSchema = z
  .string()
  .transform(normalizeCardNumber)
  .pipe(z.string().regex(/^\d{1,20}$/, 'Номер карты — от 1 до 20 цифр'));

export const assignCardSchema = z.object({ number: cardNumberSchema });

export type AssignCardDto = z.infer<typeof assignCardSchema>;

/** Query `GET /personas/by-card` — поиск владельца по номеру карты. */
export const cardOwnerQuerySchema = z.object({ number: cardNumberSchema });
export type CardOwnerQueryDto = z.infer<typeof cardOwnerQuerySchema>;

/** Владелец карты: id — чтобы открыть карточку, ФИО — для подписи. */
export interface PersonaCardOwner {
  personaId: string;
  fio: string;
}

export interface PersonaCardInfo {
  id: string;
  number: string;
  createdAt: string;
}
