import { MEDIA_HEARTBEAT_MS } from '@reflex/shared';
import { RTSP_TIMEOUTS, type RtspTimeouts } from './rtsp-session';

/** Зрителей видео на устройство и всего (ADR-0033, п. 6): память и сеть Pi. */
export const MAX_VIEWERS_PER_DEVICE = 4;
export const MAX_VIEWERS = 8;

/** Сроки хаба видео (шаг 175). Токен DI — тесты ужимают сроки, а не ждут секундами. */
export interface IntercomMediaSettings {
  /** Сессия RTSP живёт столько после ухода последнего зрителя: вернулся — картинка сразу. */
  readonly lingerMs: number;
  /** Паузы перед попытками переподключения подряд; попытки кончились — `end(unavailable)`. */
  readonly reconnectDelaysMs: readonly number[];
  readonly heartbeatMs: number;
  /** Кэш группы кадров: IDR и следующие за ним кадры, не дольше и не больше этого. */
  readonly gopMaxMs: number;
  readonly gopMaxBytes: number;
  /** Звук, накопленный за время затора у зрителя, — не больше. */
  readonly audioBacklogMs: number;
  /** Затор дольше — зритель закрывается (`end(slow)`). */
  readonly slowViewerMs: number;
  readonly rtspTimeouts: RtspTimeouts;
}

export const INTERCOM_MEDIA_SETTINGS = 'INTERCOM_MEDIA_SETTINGS';

export const DEFAULT_INTERCOM_MEDIA_SETTINGS: IntercomMediaSettings = {
  lingerMs: 10_000,
  reconnectDelaysMs: [1_000, 2_000, 5_000],
  heartbeatMs: MEDIA_HEARTBEAT_MS,
  gopMaxMs: 3_000,
  gopMaxBytes: 1024 * 1024,
  audioBacklogMs: 500,
  slowViewerMs: 5_000,
  rtspTimeouts: RTSP_TIMEOUTS,
};
