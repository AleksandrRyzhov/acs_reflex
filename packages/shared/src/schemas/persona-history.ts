import { z } from 'zod';
import type { EventType } from '../events/catalog';

/** Поля сотрудника, изменения которых попадают в историю. Порядок — порядок показа в ленте. */
export const PERSONA_HISTORY_FIELDS = [
  'lastName',
  'firstName',
  'middleName',
  'gender',
  'personnelNumber',
  'department',
  'position',
  'accessGroup',
  'phone',
  'email',
  'telegram',
  'note',
  'validFrom',
  'validUntil',
] as const;
export type PersonaHistoryField = (typeof PERSONA_HISTORY_FIELDS)[number];

/** Поля-даты: значения 'ГГГГ-ММ-ДД', клиент показывает их через formatDateOnly. */
export const PERSONA_HISTORY_DATE_FIELDS = ['validFrom', 'validUntil'] as const satisfies readonly PersonaHistoryField[];

/** Тип записи истории — тип события сотрудника; заголовок записи берётся из EVENT_CATALOG. */
export type PersonaHistoryType = Extract<EventType, `persona.${string}`>;

/**
 * Одно изменённое поле. Значения — снимки на момент изменения:
 * подразделение — путь «Завод / Цех 1 / Склад», должность и группа — имя,
 * даты — 'ГГГГ-ММ-ДД'. null — поле было (стало) пустым.
 */
export interface PersonaFieldChange {
  field: PersonaHistoryField;
  before: string | null;
  after: string | null;
}

export interface PersonaHistoryEntry {
  /** Строкой: в БД это BIGINT, а JSON не умеет BigInt. */
  id: string;
  occurredAt: string;
  type: PersonaHistoryType;
  /** EVENT_CATALOG[type].title — «Изменение сотрудника», «Отзыв карты». */
  title: string;
  actorUserId: string | null;
  actorNameSnapshot: string | null;
  actorLoginSnapshot: string | null;
  /** Номер карты или автономер (как ввёл оператор). У пин-кода и фото — всегда null. */
  identifierValue: string | null;
  changes: PersonaFieldChange[];
}

export const PERSONA_HISTORY_PAGE_SIZE = 20;

export interface PersonaHistoryPage {
  items: PersonaHistoryEntry[];
  /** Курсор следующей страницы — id последней записи; null — дальше записей нет. */
  nextCursor: string | null;
}

/** `?cursor=` — id записи: только цифры, не длиннее 19 знаков (предел BIGINT). */
export const personaHistoryQuerySchema = z.object({
  cursor: z.string().regex(/^\d{1,19}$/, 'Некорректный курсор').optional(),
});
export type PersonaHistoryQuery = z.infer<typeof personaHistoryQuerySchema>;
