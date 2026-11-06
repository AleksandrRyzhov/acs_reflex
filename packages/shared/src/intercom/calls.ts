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
