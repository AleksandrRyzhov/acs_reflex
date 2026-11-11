import type { ArchiveProgress } from '../storage/archive';

/**
 * Данные кадра общего потока SSE (шаг 194, ADR-0036) — контракт сервера и
 * клиента, один для записей аудита и транзитных кадров.
 *
 * По кадру клиент перечитывает данные (`invalidateQueries`, не `setQueryData`)
 * и решает, показать ли уведомление на открытой вкладке. Для уведомления —
 * оператор и готовая строка журнала: без них каждый клиент на каждое событие
 * шёл бы за текстом на сервер. Видимость не расширяется: кадр уходит только
 * соединениям с правом на тип события — тем, кто видит эту строку в журнале.
 */

/**
 * Колонки строки журнала с теми же именами. Догон читает только их:
 * `callId` в таблице `events` нет.
 */
export const SSE_JOURNAL_ID_FIELDS = [
  'userId',
  'personaId',
  'deviceId',
  'departmentId',
  'accessGroupId',
  'scheduleId',
  'entityId',
] as const;

/** Идентификаторы кадра. `callId` — только адресный `intercom.callForMe` (шаг 215), не колонка журнала. */
export const SSE_FRAME_ID_FIELDS = [...SSE_JOURNAL_ID_FIELDS, 'callId'] as const;

export type SseFrameIdField = (typeof SSE_FRAME_ID_FIELDS)[number];
export type SseFrameIds = Partial<Record<SseFrameIdField, string>>;

/** Кто сделал — снимок из строки журнала: имя не меняется, если оператора потом переименуют. */
export interface SseFrameActor {
  readonly id: string;
  readonly name: string;
}

export interface SseFrameData {
  readonly ids: SseFrameIds;
  /** Только у записи аудита, сделанной оператором; системное событие — без него. */
  readonly actor?: SseFrameActor;
  /** Строка журнала, не длиннее `SSE_SUMMARY_MAX_LENGTH`. */
  readonly summary?: string;
  /** Досылка по Last-Event-ID: данные перечитать, уведомление не показывать. */
  readonly replayed?: true;
  /** Ход задачи переноса журнала — только у транзитного `storage.archiveProgress` (шаг 235). */
  readonly progress?: ArchiveProgress;
}

/**
 * Предел строки журнала в кадре: уведомлению хватает начала, а кадр уходит во
 * все соединения. Самые длинные summary — массовые операции, около 150 символов.
 */
export const SSE_SUMMARY_MAX_LENGTH = 300;

export function truncateSummary(summary: string): string {
  return summary.length <= SSE_SUMMARY_MAX_LENGTH ? summary : `${summary.slice(0, SSE_SUMMARY_MAX_LENGTH - 1)}…`;
}

const ID_FIELDS: ReadonlySet<string> = new Set(SSE_FRAME_ID_FIELDS);

/**
 * Разбор `data` кадра. Не объект или нет `ids` — `null` (кадр как без данных:
 * клиент перечитывает по общему ключу). Поля не той формы отбрасываются по
 * одному, остальное остаётся. Вручную, без zod: путь горячий — каждый кадр.
 */
export function parseSseFrameData(raw: string): SseFrameData | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.ids)) return null;

  const ids: Partial<Record<SseFrameIdField, string>> = {};
  for (const [field, value] of Object.entries(parsed.ids)) {
    if (ID_FIELDS.has(field) && typeof value === 'string') ids[field as SseFrameIdField] = value;
  }

  const actor = parsed.actor;
  const data: { -readonly [K in keyof SseFrameData]: SseFrameData[K] } = { ids };
  if (isRecord(actor) && typeof actor.id === 'string' && typeof actor.name === 'string') {
    data.actor = { id: actor.id, name: actor.name };
  }
  if (typeof parsed.summary === 'string') data.summary = parsed.summary;
  if (parsed.replayed === true) data.replayed = true;
  const progress = parsed.progress;
  if (
    isRecord(progress) &&
    typeof progress.done === 'number' &&
    typeof progress.total === 'number' &&
    typeof progress.month === 'string'
  ) {
    data.progress = { done: progress.done, total: progress.total, month: progress.month };
  }
  return data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
