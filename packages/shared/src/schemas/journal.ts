import { z } from 'zod';
import { ALL_EVENT_TYPES, isEventType } from '../events/catalog';

/**
 * Период по умолчанию, когда оператор не задал `from` явно (шаг 43).
 *
 * Запрос без фильтров по годовому журналу на Pi — не то, что должно
 * происходить одним кликом (см. задание шага): сервер сам подставляет
 * нижнюю границу, а не полагается на клиента.
 */
export const JOURNAL_DEFAULT_RANGE_HOURS = 24;

/** Размер страницы журнала — фиксированный, без параметра limit от клиента. */
export const JOURNAL_PAGE_SIZE = 50;

const eventTypeSchema = z.string().refine(isEventType, {
  message: `Допустимые типы: ${ALL_EVENT_TYPES.join(', ')}`,
});

/**
 * Курсор keyset-пагинации: последняя увиденная пара (occurredAt, id)
 * с предыдущей страницы. Ключ страницы, а не смещение — OFFSET на
 * растущем журнале заставлял бы Postgres читать и отбрасывать строки
 * (задание шага 43).
 */
export const journalCursorSchema = z.object({
  occurredAt: z.iso.datetime({ offset: true }),
  id: z.string().min(1),
});

export type JournalCursor = z.infer<typeof journalCursorSchema>;

/**
 * Курсор в query-строке — `occurredAt|id` одним значением, а не JSON:
 * проще прочитать глазами в адресной строке и не требует экранирования
 * кавычек при передаче через URLSearchParams.
 */
const cursorParamSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (!value) return undefined;
    const separatorIndex = value.lastIndexOf('|');
    const parsed =
      separatorIndex > 0
        ? journalCursorSchema.safeParse({
            occurredAt: value.slice(0, separatorIndex),
            id: value.slice(separatorIndex + 1),
          })
        : undefined;

    if (!parsed?.success) {
      ctx.addIssue({ code: 'custom', message: 'Некорректный курсор пагинации' });
      return z.NEVER;
    }
    return parsed.data;
  });

/** Query-параметры `GET /events`. Список типов приходит строкой через запятую. */
export const journalQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  types: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : undefined))
    .pipe(z.array(eventTypeSchema).optional()),
  actorUserId: z.string().min(1).optional(),
  personaId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  cursor: cursorParamSchema,
});

/** Сериализует курсор для `?cursor=` следующей страницы. */
export function encodeJournalCursor(cursor: JournalCursor): string {
  return `${cursor.occurredAt}|${cursor.id}`;
}

export type JournalQueryDto = z.infer<typeof journalQuerySchema>;

/** Одна строка журнала — снапшоты вместо live-данных, событие переживает удаление сущности. */
export interface JournalEntry {
  id: string;
  occurredAt: string;
  type: string;
  title: string;
  summary: string;
  actorUserId: string | null;
  actorNameSnapshot: string | null;
  actorLoginSnapshot: string | null;
  personaId: string | null;
  personaNameSnapshot: string | null;
  userId: string | null;
  userLoginSnapshot: string | null;
  deviceId: string | null;
  deviceNameSnapshot: string | null;
  departmentId: string | null;
  departmentNameSnapshot: string | null;
  accessGroupId: string | null;
  accessGroupNameSnapshot: string | null;
  scheduleId: string | null;
  scheduleNameSnapshot: string | null;
  affectedCount: number | null;
}

/** Страница журнала: строки плюс курсор для следующего запроса `?cursor=`. */
export interface JournalPage {
  items: JournalEntry[];
  nextCursor: JournalCursor | null;
}
