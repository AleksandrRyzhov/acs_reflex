import { z } from 'zod';
import { ACCESS_EVENT_CATEGORIES, type AccessEventCategory, type AccessEventSeverity } from '../events/access-catalog';
import { entityIdSchema } from './common';
import { DEVICE_DIRECTIONS, type DeviceDirection } from './device';

/**
 * Кадр прохода — `GET /access-events/:deviceId/:serialNo/:time/photo` (шаг 102,
 * ADR-0017). Кадр находится по событию: устройство, номер события в журнале
 * терминала и время устройства в секундах Unix (`device_reported_at`, а если
 * его нет — `occurred_at`). Номер без времени не однозначен: после сброса
 * журнала терминала нумерация начинается заново.
 */
export const accessEventPhotoParamsSchema = z.object({
  deviceId: entityIdSchema,
  // ISAPI: serialNo 1…3 000 000 000.
  serialNo: z.string().regex(/^[1-9]\d{0,9}$/, 'Некорректный номер события'),
  time: z.string().regex(/^\d{1,11}$/, 'Некорректное время события'),
});

export type AccessEventPhotoParamsDto = z.infer<typeof accessEventPhotoParamsSchema>;

// ---------------------------------------------------------------- журнал проходов (шаг 103)

/**
 * Период по умолчанию — сутки, как у журнала действий (шаг 43): запрос без
 * `from` по бессрочной таблице проходов не должен читать годы одним кликом.
 */
export const ACCESS_EVENTS_DEFAULT_RANGE_HOURS = 24;

/** Размер страницы — фиксированный, без параметра limit от клиента (как журнал). */
export const ACCESS_EVENTS_PAGE_SIZE = 50;

/** Не больше стольких значений в одном фильтре-списке: строка запроса не резиновая. */
const MAX_FILTER_VALUES = 200;

const ACCESS_EVENT_CATEGORY_KEYS = Object.keys(ACCESS_EVENT_CATEGORIES) as [AccessEventCategory, ...AccessEventCategory[]];

/**
 * Курсор keyset-пагинации — последняя строка страницы в порядке выдачи
 * `(occurredAt, deviceId, serialNo)` по убыванию: первичный ключ таблицы,
 * поэтому порядок однозначен и строки одной секунды не теряются между
 * страницами.
 */
export const accessEventsCursorSchema = z.object({
  occurredAt: z.iso.datetime({ offset: true }),
  deviceId: entityIdSchema,
  serialNo: z.string().regex(/^\d{1,10}$/),
});

export type AccessEventsCursor = z.infer<typeof accessEventsCursorSchema>;

/** Курсор в query — `occurredAt|deviceId|serialNo` одним значением, как у журнала. */
export function encodeAccessEventsCursor(cursor: AccessEventsCursor): string {
  return `${cursor.occurredAt}|${cursor.deviceId}|${cursor.serialNo}`;
}

const cursorParamSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (!value) return undefined;
    const [occurredAt, deviceId, serialNo, ...rest] = value.split('|');
    const parsed = rest.length === 0 ? accessEventsCursorSchema.safeParse({ occurredAt, deviceId, serialNo }) : undefined;
    if (!parsed?.success) {
      ctx.addIssue({ code: 'custom', message: 'Некорректный курсор пагинации' });
      return z.NEVER;
    }
    return parsed.data;
  });

/** Список через запятую: `?devices=a,b`. Пустая строка — фильтра нет. */
function listParam<T extends z.ZodType<unknown, string>>(item: T) {
  return z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : undefined))
    .pipe(z.array(item).max(MAX_FILTER_VALUES, `Не больше ${MAX_FILTER_VALUES} значений`).optional());
}

/**
 * Query-параметры `GET /access-events`. Фильтры одного вида — «любой из»,
 * разных видов — «и». `departments` — вместе с вложенными подразделениями:
 * проходы отдела ищут вместе с его группами.
 */
export const accessEventsQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  devices: listParam(entityIdSchema),
  personas: listParam(entityIdSchema),
  departments: listParam(entityIdSchema),
  categories: listParam(z.enum(ACCESS_EVENT_CATEGORY_KEYS)),
  direction: z.enum(DEVICE_DIRECTIONS).optional(),
  cursor: cursorParamSchema,
  /**
   * Только строки строго новее этого ключа — догрузка живой ленты: клиент
   * спрашивает «что пришло выше верхней показанной строки» и получает
   * обычно одну-две строки вместо целой первой страницы. Порядок и размер
   * страницы те же; `nextCursor` не `null` — новых больше страницы, следующая
   * страница — с тем же `after` и этим `cursor` (между ними).
   */
  after: cursorParamSchema,
});

export type AccessEventsQueryDto = z.infer<typeof accessEventsQuerySchema>;

/**
 * Строка журнала проходов. Название, категория и важность — из каталога
 * (`describeAccessEvent`) при чтении; ФИО и подразделение — из текущих
 * данных (сотрудники физически не удаляются, ADR-0015, п. 8).
 */
export interface AccessEventEntry {
  deviceId: string;
  /** Номер события в журнале терминала; строкой — до 3 000 000 000, больше int32. */
  serialNo: string;
  occurredAt: string;
  /** Время терминала, если оно было неправдоподобным и в `occurredAt` записано время приёма. */
  deviceReportedAt: string | null;
  receivedAt: string;
  major: number;
  minor: number;
  /** `0x5/0x4b` — как в event-codes.md. */
  code: string;
  category: AccessEventCategory;
  severity: AccessEventSeverity;
  title: string;
  /** Текущее имя устройства; удалено — имя на момент приёма. */
  deviceName: string;
  personaId: string | null;
  /** ФИО; `null` — сотрудник не найден (чужой на терминале — см. `deviceUserName`). */
  personaName: string | null;
  /** Сотрудник удалён после прохода (в корзине). */
  personaDeleted: boolean;
  departmentId: string | null;
  /** Название подразделения; `null` — нет или удалено. */
  departmentName: string | null;
  employeeNo: string | null;
  /** Имя с терминала — только у тех, кого в системе нет. */
  deviceUserName: string | null;
  cardNo: string | null;
  verifyMode: string | null;
  attendanceStatus: string | null;
  doorNo: number | null;
  readerNo: number | null;
  direction: DeviceDirection | null;
  /** Кадр прохода, если он сохранён (шаг 102); `null` — кадра нет. */
  photoUrl: string | null;
  /**
   * Кадра нет, и событие старше срока хранения кадров (шаг 104): кадр, если
   * терминал его снимал, удалён по сроку. Снимал ли — сервер не знает (у
   * прохода картой кадра не бывает, ADR-0017), поэтому признак значит «срок
   * истёк», а не «кадр был». Срок знает только сервер — клиент его не считает.
   */
  photoExpired: boolean;
}

export interface AccessEventsPage {
  items: AccessEventEntry[];
  nextCursor: AccessEventsCursor | null;
}
