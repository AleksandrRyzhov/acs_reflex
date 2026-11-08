import { z } from 'zod';
import type { DevicePlacement } from '../schemas/territory';

/**
 * Вызов по номеру (шаг 215). `callId` — 128 случайных бит, как `talkId`.
 * Состояние живёт в памяти сервера; в этот тип попадает только то, что
 * видит адресат (`GET /api/intercom/calls/mine`).
 */
export const intercomCallIdSchema = z.string().regex(/^[0-9a-f]{32}$/);

export const INTERCOM_CALL_MISS_REASONS = ['noAnswer', 'unavailable', 'allDeclined', 'cancelled'] as const;
export type IntercomCallMissReason = (typeof INTERCOM_CALL_MISS_REASONS)[number];

/** Фаза, которую ещё можно увидеть в «моих вызовах». Пропущенный сюда не входит (шаг 217). */
export type IntercomCallState = 'ringing' | 'answering' | 'talking';

export interface IncomingCallView {
  callId: string;
  device: {
    id: string;
    name: string;
    placement: DevicePlacement | null;
  };
  number: {
    number: string;
    name: string;
    canOpenDoor: boolean;
  };
  state: IntercomCallState;
  /** Сколько секунд звонит (с `180 Ringing`). */
  ringingSeconds: number;
  answeredBy: { id: string; name: string } | null;
  /** Сколько адресатов ещё видят вызов (шаг 179): больше одного — «Отклонить» гасит только у себя. */
  recipientCount: number;
}

// ------------------------------------------------- пропущенные вызовы (шаг 217)

export const INTERCOM_CALL_ORIGINS = ['sip', 'center'] as const;
export type IntercomCallOrigin = (typeof INTERCOM_CALL_ORIGINS)[number];

/** Сколько дней назад отдаёт `GET /intercom/calls/missed`: старше — только журнал. */
export const MISSED_CALLS_MAX_DAYS = 7;

/** Больше строк за раз не отдаётся (`all=1` у администратора за неделю). */
export const MISSED_CALLS_LIMIT = 200;

/**
 * `since` — не раньше `MISSED_CALLS_MAX_DAYS` назад (раньше — обрезается);
 * `all=1` — все пропущенные, только с `intercom.manage`.
 */
export const missedCallsQuerySchema = z.object({
  since: z.iso.datetime({ offset: true }).optional(),
  all: z.enum(['0', '1']).optional(),
});
export type MissedCallsQueryDto = z.infer<typeof missedCallsQuerySchema>;

export const missedCallIdSchema = z.uuid();

/** Пропущенный вызов (`GET /api/intercom/calls/missed`). Имена — снимки на момент вызова. */
export interface MissedCallView {
  id: string;
  /** Начало вызова. */
  occurredAt: string;
  /** `id` — `null`, если устройства уже нет. */
  device: { id: string | null; name: string };
  /** `number` пуст — у «Центра» не было номера. `id` — `null`, если номер удалён. */
  number: { id: string | null; number: string; name: string };
  origin: IntercomCallOrigin;
  reason: IntercomCallMissReason;
  /** Сколько секунд звонил. */
  ringSeconds: number;
  /** Снимок звонящего снят и ещё в сроке хранения: `GET …/missed/:id/snapshot`. */
  hasSnapshot: boolean;
}

/** Адрес снимка звонящего — его отдаёт и журнал (`photoUrl` записи `intercom.callMissed`). */
export function missedCallSnapshotUrl(id: string): string {
  return `/api/intercom/calls/missed/${id}/snapshot`;
}
