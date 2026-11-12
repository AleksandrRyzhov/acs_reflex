import { z } from 'zod';
import { EVENT_KIND_CATEGORIES, type EventKindCategory } from '../events/kinds';
import { isEventType, isTransientEventType, type JournalEventType } from '../events/catalog';
import { EVENT_SEVERITIES, type EventSeverity } from '../events/severity';
import { booleanParam, entityIdSchema, listParam, territoryIdParam } from './common';
import type { PassageOutcome } from './device';
import type { TerritoryMovement } from './territory';

/**
 * Период по умолчанию, когда оператор не задал `from` явно (шаг 43).
 *
 * Журнал бессрочный (ADR-0023, п. 7) — запрос без периода не должен читать
 * годы одним кликом: сервер сам подставляет нижнюю границу, а не полагается
 * на клиента.
 */
export const JOURNAL_DEFAULT_RANGE_HOURS = 24;

/** Размер страницы журнала — фиксированный, без параметра limit от клиента. */
export const JOURNAL_PAGE_SIZE = 50;

// ---------------------------------------------------------------- типы событий в фильтре

/**
 * Категория события терминала как тип журнала (ADR-0023, п. 9): видов
 * событий сотня, оператору нужна категория. Префикс `acs.` (ISAPI
 * AcsEvent) не пересекается с типами каталога аудита.
 */
export type AcsJournalType = `acs.${EventKindCategory}`;

const ACS_PREFIX = 'acs.';

export const ACS_JOURNAL_TYPES: readonly AcsJournalType[] = (Object.keys(EVENT_KIND_CATEGORIES) as EventKindCategory[]).map(
  (category) => `${ACS_PREFIX}${category}` as AcsJournalType,
);

export function acsJournalType(category: EventKindCategory): AcsJournalType {
  return `${ACS_PREFIX}${category}` as AcsJournalType;
}

export function isAcsJournalType(value: string): value is AcsJournalType {
  return value.startsWith(ACS_PREFIX) && Object.hasOwn(EVENT_KIND_CATEGORIES, value.slice(ACS_PREFIX.length));
}

export function acsCategoryOf(type: AcsJournalType): EventKindCategory {
  return type.slice(ACS_PREFIX.length) as EventKindCategory;
}

/** Тип строки журнала: тип записи аудита или категория события терминала. */
export type JournalType = JournalEventType | AcsJournalType;

/** Транзитные типы в журнал не пишутся (шаг 95) — фильтр по ним был бы тупиком. */
export function isJournalType(value: string): value is JournalType {
  return isAcsJournalType(value) || (isEventType(value) && !isTransientEventType(value));
}

/**
 * Откуда событие (ADR-0023, п. 11): `access` — журнал терминала (проходы,
 * двери, тревоги), `operator` — действие оператора, `system` — запись аудита
 * без оператора (связь устройств, запуск, разрывы журнала терминала).
 */
export const JOURNAL_SOURCES = ['access', 'operator', 'system'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];

// ---------------------------------------------------------------- курсор

/**
 * Курсор keyset-пагинации — последняя строка страницы в порядке выдачи
 * `(occurredAt, id)` по убыванию: первичный ключ `events` (ADR-0023, п. 4),
 * поэтому порядок однозначен и строки одной миллисекунды не теряются между
 * страницами. `id` — BIGINT строкой: в JSON число такого размера теряет точность.
 */
export const journalCursorSchema = z.object({
  occurredAt: z.iso.datetime({ offset: true }),
  id: z.string().regex(/^\d{1,19}$/),
});

export type JournalCursor = z.infer<typeof journalCursorSchema>;

/**
 * Курсор в query-строке — `occurredAt|id` одним значением, а не JSON:
 * проще прочитать глазами в адресной строке и не требует экранирования.
 */
export function encodeJournalCursor(cursor: JournalCursor): string {
  return `${cursor.occurredAt}|${cursor.id}`;
}

const cursorParamSchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (!value) return undefined;
    const [occurredAt, id, ...rest] = value.split('|');
    const parsed = rest.length === 0 ? journalCursorSchema.safeParse({ occurredAt, id }) : undefined;
    if (!parsed?.success) {
      ctx.addIssue({ code: 'custom', message: 'Некорректный курсор пагинации' });
      return z.NEVER;
    }
    return parsed.data;
  });

// ---------------------------------------------------------------- запрос

const journalTypeSchema = z.custom<JournalType>((value) => typeof value === 'string' && isJournalType(value), {
  message: 'Неизвестный тип события',
});

/**
 * Query-параметры `GET /events` (ADR-0023, п. 13). Значения одного фильтра —
 * «любое из», разных фильтров — «и». `departments` — вместе с вложенными
 * подразделениями. Фильтры по сотруднику, устройству,
 * подразделению касаются обоих видов строк: у записи аудита это сущность, о
 * которой она («изменён сотрудник», «потеряна связь с устройством»).
 * `territories` — только события терминала, где зона — откуда или куда;
 * записи аудита при этом фильтре не выводятся (ADR-0025, п. 8).
 */
export const journalQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  types: listParam(journalTypeSchema),
  severities: listParam(z.enum(EVENT_SEVERITIES)),
  sources: listParam(z.enum(JOURNAL_SOURCES)),
  personas: listParam(entityIdSchema),
  devices: listParam(entityIdSchema),
  departments: listParam(entityIdSchema),
  /** Номера зон (ADR-0025, п. 2 — `INT`, не UUID). */
  territories: listParam(territoryIdParam),
  /** Операторы, совершившие действие. */
  actors: listParam(entityIdSchema),
  /** Описание записи аудита, номер карты или имя с терминала. */
  search: z.string().trim().min(1).max(100).optional(),
  cursor: cursorParamSchema,
  /**
   * Только строки строго новее этого ключа — хвост живой ленты: клиент
   * спрашивает «что пришло выше верхней показанной строки» и получает
   * обычно одну-две строки вместо целой первой страницы. Порядок и размер
   * страницы те же; `nextCursor` не `null` — новых больше страницы, следующая
   * страница — с тем же `after` и этим `cursor` (между ними).
   */
  after: cursorParamSchema,
  /**
   * «+ архивные события» (ADR-0047, п. 18): когда оперативные события периода
   * кончились, лента продолжается в `events_archive`. Вместе с `after`
   * игнорируется — живой хвост всегда свежий.
   */
  archive: booleanParam.default(false),
});

export type JournalQueryDto = z.infer<typeof journalQuerySchema>;

/**
 * Кадр прохода — `GET /events/:deviceId/:serialNo/:time/photo` (шаг 102,
 * ADR-0017). Кадр находится по событию: устройство, номер события в журнале
 * терминала и время устройства в секундах Unix (`device_reported_at`, а если
 * его нет — `occurred_at`). Номер без времени не однозначен: после сброса
 * журнала терминала нумерация начинается заново.
 */
export const journalPhotoParamsSchema = z.object({
  deviceId: entityIdSchema,
  // ISAPI: serialNo 1…3 000 000 000.
  serialNo: z.string().regex(/^[1-9]\d{0,9}$/, 'Некорректный номер события'),
  time: z.string().regex(/^\d{1,11}$/, 'Некорректное время события'),
});

export type JournalPhotoParamsDto = z.infer<typeof journalPhotoParamsSchema>;

// ---------------------------------------------------------------- ответ

/**
 * Общее у строк обоих видов. Имена — текущие (сотрудники физически не
 * удаляются, ADR-0015, п. 8); устройства и подразделения, которых уже нет, —
 * по снимку в строке (ADR-0023, п. 6).
 */
interface JournalEntryBase {
  /** BIGINT строкой. */
  id: string;
  occurredAt: string;
  /** Тип аудита или `acs.<категория>`; тип, которого больше нет в каталоге, — как записан. */
  type: string;
  title: string;
  severity: EventSeverity;
  personaId: string | null;
  /** ФИО; `null` — сотрудника нет (у события терминала — чужой человек, см. `deviceUserName`). */
  personaName: string | null;
  /** Сотрудник удалён (в корзине) — ФИО остаётся, карточка покажет «удалён». */
  personaDeleted: boolean;
  departmentId: string | null;
  departmentName: string | null;
  deviceId: string | null;
  deviceName: string | null;
  /** Устройства больше нет: имя — снимок на момент события, ссылки нет. */
  deviceDeleted: boolean;
}

/** Запись аудита: действие оператора или системы. */
export interface AuditJournalEntry extends JournalEntryBase {
  kind: 'audit';
  /** Готовая строка, собранная при записи (шаг 34). */
  summary: string;
  actorUserId: string | null;
  actorName: string | null;
  actorLogin: string | null;
  /** Пользователь системы, над которым действие («изменены права»). */
  userId: string | null;
  userLogin: string | null;
  accessGroupId: string | null;
  accessGroupName: string | null;
  scheduleId: string | null;
  scheduleName: string | null;
  affectedCount: number | null;
  /** Снимок звонящего у `intercom.callMissed` (шаг 217), пока он в сроке хранения; иначе `null`. */
  photoUrl: string | null;
}

/**
 * Событие журнала терминала. Название, категория и важность — из каталога
 * видов (`EVENT_KINDS`) по виду строки (ADR-0049, п. 5).
 */
export interface AccessJournalEntry extends JournalEntryBase {
  kind: 'access';
  deviceId: string;
  deviceName: string;
  /** Номер события в журнале терминала; строкой — до 3 000 000 000. */
  serialNo: string;
  /** Код производителя для диагностики (`0x5/0x4b` у ISAPI); оператор видит его подсказкой. */
  code: string;
  category: EventKindCategory;
  /** Время терминала, если оно было неправдоподобным и в `occurredAt` записано время приёма. */
  deviceReportedAt: string | null;
  receivedAt: string;
  employeeNo: string | null;
  /** Имя с терминала — только у тех, кого в системе нет. */
  deviceUserName: string | null;
  cardNo: string | null;
  verifyMode: string | null;
  attendanceStatus: string | null;
  doorNo: number | null;
  readerNo: number | null;
  /** Кадр прохода, если он сохранён (шаг 102); `null` — кадра нет. */
  photoUrl: string | null;
  /**
   * Кадра нет, и событие старше срока хранения кадров (шаг 104): кадр, если
   * терминал его снимал, удалён по сроку. Снимал ли — сервер не знает (у
   * прохода картой кадра не бывает, ADR-0017), поэтому признак значит «срок
   * истёк», а не «кадр был».
   */
  photoExpired: boolean;
  /**
   * Итог прохода по датчику двери (ADR-0024): `confirmed` — дверь открыли,
   * `abandoned` — отказ от прохода. `null` — не проход, устройство фиксирует
   * проход по предъявлению или итог ещё не известен.
   */
  passageOutcome: PassageOutcome | null;
  /**
   * Откуда и куда по размещению двери на момент приёма (ADR-0025, п. 5);
   * имена зон — текущие, скрытая зона — с пометкой. `null` — направления нет.
   */
  movement: TerritoryMovement | null;
}

export type JournalEntry = AuditJournalEntry | AccessJournalEntry;

/**
 * Итоги доступа по датчику двери за последние минуты (ADR-0024) —
 * `GET /events/passage-outcomes`. Итог известен через секунды после строки
 * доступа, и живая лента накладывает его на уже показанные строки по ключу
 * строки терминала `(deviceId, occurredAt, serialNo)`, не перечитывая страницы.
 */
export interface PassageOutcomeMark {
  deviceId: string;
  occurredAt: string;
  serialNo: string;
  outcome: PassageOutcome;
}

/** За сколько минут отдаются итоги: доступ решается за секунды, остальное — запас на догон терминала. */
export const PASSAGE_OUTCOMES_RECENT_MINUTES = 10;

/** Страница журнала: строки плюс курсор для следующего запроса `?cursor=`. */
export interface JournalPage {
  items: JournalEntry[];
  nextCursor: JournalCursor | null;
  archive: JournalArchiveInfo;
}

/**
 * Архив журнала для этой страницы (ADR-0047, п. 18). `boundary` — первый
 * месяц не в архиве, `ГГГГ-ММ-01` (как `GET /events-archive/state`); `null` —
 * архив пуст. `skipped` — период начинается раньше границы, а архив не
 * включён: по нему клиент пишет в конце ленты «Более ранние события — в архиве».
 */
export interface JournalArchiveInfo {
  boundary: string | null;
  skipped: boolean;
}
