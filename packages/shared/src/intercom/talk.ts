import { z } from 'zod';

/**
 * Разговор оператора с терминалом (шаг 176, ADR-0033, п. 3): браузер шлёт
 * голос кусками µ-law 8 кГц — `POST /api/intercom/talk/:talkId/audio` по
 * ~100 мс, номер куска в заголовке `X-Seq`. Сервер пишет куски в один долгий
 * `PUT audioData` терминала (разведка 173, Д5) и ничего не хранит.
 */

/** 200 мс µ-law 8 кГц — байт на отсчёт. Больше — 413. */
export const INTERCOM_TALK_CHUNK_MAX_BYTES = 1600;

/** Заголовок с номером куска: целое ≥ 0, по порядку; повтор и опоздавший — игнор. */
export const INTERCOM_TALK_SEQ_HEADER = 'X-Seq';

/** Номер куска не больше 2³² − 1: 10 кусков в секунду — больше десяти лет разговора. */
export const INTERCOM_TALK_SEQ_MAX = 0xffff_ffff;

/** `talkId` — 128 случайных бит в hex. */
export const intercomTalkIdSchema = z.string().regex(/^[0-9a-f]{32}$/);

/** Ответ `POST /api/intercom/:deviceId/talk`. */
export type IntercomTalkStarted = { talkId: string };

/** Ответ `GET /api/intercom/:deviceId/status`: экран показывает «говорит Петров». */
export type IntercomStatus = {
  /** `userId` (шаг 179) — окно не пишет «Сейчас говорит» про свой же разговор из другой вкладки. */
  talking: { userId: string; userName: string; startedAt: string } | null;
  /** Открытых потоков видео устройства. */
  viewers: number;
  online: boolean;
};

/**
 * Почему разговор закончился — `{reason}` записи `intercom.talkEnded` словами
 * из `UI_MESSAGES.intercom.talkEndReasons`.
 */
export const INTERCOM_TALK_END_REASONS = [
  'operator',
  'silence',
  'timeLimit',
  'mediaClosed',
  'loggedOut',
  'permissions',
  'deviceOffline',
  'deviceDropped',
  'shutdown',
  'mediaLost',
] as const;

export type IntercomTalkEndReason = (typeof INTERCOM_TALK_END_REASONS)[number];
