import {
  JOURNAL_SOURCES,
  entityIdSchema,
  isJournalType,
  type JournalSource,
  type JournalType,
} from '@reflex/shared';
import { z } from 'zod';
import type { JournalListParams } from '../../api/journal';

/**
 * Период журнала. Скользящие (`day`, `week`, `month`) — от «сейчас» назад;
 * `today` и `yesterday` — календарные сутки по местному времени; `custom` —
 * границы заданы оператором (`from`, `to`).
 */
export const JOURNAL_PERIODS = ['day', 'today', 'yesterday', 'week', 'month', 'custom'] as const;
export type JournalPeriod = (typeof JOURNAL_PERIODS)[number];

const DAY_MS = 24 * 3_600_000;
const ROLLING_DAYS = { week: 7, month: 30 } as const;

/** Граница своего периода в URL: местное время `ГГГГ-ММ-ДДTЧЧ:ММ`. */
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Зоны — номера (ADR-0025, п. 2), а не UUID, как у остальных списков. */
const TERRITORY_ID = /^\d{1,9}$/;
const TERRITORY_LIST = /^\d{1,9}(,\d{1,9})*$/;

/**
 * Параметры URL журнала — всё состояние фильтра: ссылку можно переслать,
 * «Назад» возвращает прежний фильтр, перезагрузка его не сбрасывает. Им же
 * открывают журнал из карточки сотрудника или устройства (`persona`,
 * `device`, `period`). Страница фильтра (`/journal/filter`) читает и пишет
 * те же параметры.
 *
 * Списки — строкой через запятую, а не массивом: роутер записал бы массив
 * JSON-ом (`?types=%5B%22…`). Испорченный параметр откатывается к «нет
 * фильтра» по своему полю (`.catch`), а не ломает экран.
 */
export const journalSearchSchema = z.object({
  src: z.enum(JOURNAL_SOURCES).optional().catch(undefined),
  period: z.enum(JOURNAL_PERIODS).optional().catch(undefined),
  from: z.string().regex(LOCAL_DATE_TIME).optional().catch(undefined),
  to: z.string().regex(LOCAL_DATE_TIME).optional().catch(undefined),
  /** Число из набранной руками ссылки (`?q=1111`) роутер разбирает как JSON — возвращается строкой. */
  q: z.preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string().trim().min(1).max(100).optional()).catch(undefined),
  types: z.string().optional().catch(undefined),
  persona: z.string().optional().catch(undefined),
  dep: z.string().optional().catch(undefined),
  device: z.string().optional().catch(undefined),
  actor: z.string().optional().catch(undefined),
  /** Номера зон (шаг 135). Одно число роутер разбирает как JSON — возвращается строкой, как `q`. */
  territories: z
    .preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string().regex(TERRITORY_LIST).optional())
    .catch(undefined),
  /** «+ архивные события» (ADR-0047, п. 18; шаг 239): только `archive=1`, выключено — параметра нет. */
  archive: z.literal(1).optional().catch(undefined),
});

export type JournalSearch = z.infer<typeof journalSearchSchema>;

/** Значения списка из URL; чужие и испорченные отбрасываются. */
export function splitList(value: string | undefined): string[] {
  return value ? value.split(',').filter((id) => entityIdSchema.safeParse(id).success) : [];
}

/** Номера зон из URL — строками, как значения `MultiSelect`. */
export function splitTerritories(value: string | undefined): string[] {
  return value ? value.split(',').filter((id) => TERRITORY_ID.test(id)) : [];
}

export function splitTypes(value: string | undefined): JournalType[] {
  return value ? value.split(',').filter(isJournalType) : [];
}

/** Список обратно в URL; пустой — параметра нет. */
export function joinList(values: readonly string[]): string | undefined {
  return values.length > 0 ? values.join(',') : undefined;
}

/** Задан ли свой период хоть одной границей (без них он равен последним суткам). */
function hasPeriod(search: JournalSearch): boolean {
  const period = search.period ?? 'day';
  if (period === 'custom') return Boolean(search.from || search.to);
  return period !== 'day';
}

/**
 * Сколько условий фильтра задано — число на кнопке «Фильтр». Вкладка
 * источника не считается: она на виду над лентой и сбрасывается сама.
 */
export function filterCount(search: JournalSearch): number {
  return [hasPeriod(search), search.q, search.types, search.persona, search.dep, search.device, search.actor, search.territories].filter(
    Boolean,
  ).length;
}

/** Фильтр без условий — вкладка источника остаётся. */
export function clearFilters(search: JournalSearch): JournalSearch {
  return { src: search.src };
}

/** Граница из URL → время; испорченная — нет границы. */
export function parseLocal(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function startOfDay(now: number, daysBack = 0): Date {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysBack);
  return date;
}

/**
 * Границы периода. `to` включает всю свою минуту: «по 18:00» — это и
 * 18:00:40 тоже (сервер сравнивает `lte`).
 */
export function periodBounds(search: JournalSearch, now: number): { from?: Date; to?: Date } {
  switch (search.period ?? 'day') {
    // Без from: сутки подставит сервер (JOURNAL_DEFAULT_RANGE_HOURS).
    case 'day':
      return {};
    case 'today':
      return { from: startOfDay(now) };
    case 'yesterday':
      return { from: startOfDay(now, 1), to: new Date(startOfDay(now).getTime() - 1) };
    case 'week':
    case 'month':
      return { from: new Date(now - ROLLING_DAYS[search.period as 'week' | 'month'] * DAY_MS) };
    case 'custom': {
      const to = parseLocal(search.to);
      // Только конец (ссылка, набранная руками) — с начала его дня, а не «сутки до сейчас» сервера.
      const from = parseLocal(search.from) ?? (to && startOfDay(to.getTime()));
      return { from, to: to && new Date(to.getTime() + 59_999) };
    }
  }
}

/**
 * Параметры запроса журнала. `now` — момент выбора периода: вычисленное на
 * каждом рендере начало меняло бы ключ запроса и перезапрашивало бы ленту
 * бесконечно; дальше ленту пополняет хвост.
 */
export function journalParams(search: JournalSearch, now: number): JournalListParams {
  const { from, to } = periodBounds(search, now);
  const sources: JournalSource[] | undefined = search.src ? [search.src] : undefined;
  return {
    from: from?.toISOString(),
    to: to?.toISOString(),
    types: splitTypes(search.types),
    sources,
    personas: splitList(search.persona),
    devices: splitList(search.device),
    departments: splitList(search.dep),
    actors: splitList(search.actor),
    territories: splitTerritories(search.territories),
    search: search.q,
    archive: search.archive === 1 || undefined,
  };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Время → граница своего периода для URL (`ГГГГ-ММ-ДДTЧЧ:ММ`, местное). */
export function toLocalValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
