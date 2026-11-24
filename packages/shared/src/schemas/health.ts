import type { DevicesHealth } from './device-diagnostics';
import type { EventLoopLag } from './system';

/**
 * Проблемы, которые видит `/api/health` (шаг 81), — коды для мониторинга и
 * экрана «Система». Без подробностей: health отвечает без сессии.
 *
 * - `database.unavailable`, `disk.critical` — сервер не работает (`down`, 503);
 * - остальные — работает с оговорками (`degraded`, 200).
 */
export const HEALTH_PROBLEMS = [
  'database.unavailable',
  'disk.critical',
  'disk.low',
  'disk.fillingSoon',
  'disk.fillingFast',
  'pinKey.mismatch',
  'deviceKey.mismatch',
  'photoPreview.unavailable',
  'clock.untrusted',
  'clock.suspect',
  'events.partitionsLow',
  'license.restricted',
  'license.grace',
  'backup.missing',
  'backup.failed',
  'backup.stale',
  'telegram.unreachable',
  'telegram.keyMismatch',
  'mail.unreachable',
  'mail.authFailed',
  'mail.keyMismatch',
  'intercom.sipNotRegistered',
  'events.archiveFailing',
] as const;
export type HealthProblem = (typeof HEALTH_PROBLEMS)[number];

/** Проблемы, при которых сервер не работает: health отвечает 503. */
export const HEALTH_FATAL_PROBLEMS: readonly HealthProblem[] = ['database.unavailable', 'disk.critical'];

/**
 * Проблемы, которые на главной видны красным: нужен оператор, и быстро (шаг 242,
 * ADR-0048, п. 11). Остальные — обычные замечания.
 */
export const HEALTH_URGENT_PROBLEMS: readonly HealthProblem[] = [
  'database.unavailable',
  'disk.critical',
  'disk.low',
  'disk.fillingFast',
];

/** `ok` — всё в порядке; `degraded` — работает с оговорками; `down` — не работает (503). */
export type HealthStatus = 'ok' | 'degraded' | 'down';

/** Ответ `GET /api/health` — без сессии, поэтому только числа и признаки. */
export interface HealthResponse {
  status: HealthStatus;
  problems: HealthProblem[];
  /** Версия сервера — для поддержки и обновлений (шаг 84). */
  version: string;
  environment: string;
  uptimeSeconds: number;
  database: {
    ok: boolean;
    /** Время ответа на `SELECT 1`, мс; `null` — база не ответила. */
    latencyMs: number | null;
  };
  /** Диск с данными (фото, кадры проходов; на Pi — та же SD-карта, что у базы). */
  disk: {
    /** Свободно для процесса, байт; `null` — не удалось узнать. */
    freeBytes: number | null;
    low: boolean;
    critical: boolean;
    /**
     * Через сколько дней по прогнозу место кончится при сохранённых сроках (шаг 242,
     * ADR-0048); `null` — прогноза нет (мало данных) или дольше 10 лет.
     */
    daysLeft: number | null;
  };
  /**
   * Часы сервера (шаг 97): `trusted: false` — время терминалам не выставляется;
   * `suspect` — часы терминалов в среднем расходятся с сервером больше чем на 2 мин.
   * Само время без сессии не отдаётся (ADR-0014): клиенту его даёт `/auth/me`.
   */
  clock: { trusted: boolean; suspect: boolean };
  /**
   * Устройства (шаг 125): только агрегаты. `null` — база недоступна, состояние
   * устройств не прочитать.
   */
  devices: DevicesHealth | null;
  /**
   * Резервное копирование (шаг 83): когда была последняя удачная копия и
   * удалась ли последняя попытка. `null` — бэкап здесь не ведётся
   * (`BACKUP_STATUS_FILE` не задан). Подробности — в `/api/system`.
   */
  backup: { lastSuccessAt: string | null; ok: boolean } | null;
  /**
   * Задержка цикла событий за последнюю минуту — для прогона на плате и мониторинга.
   * Только число: в `problems` не попадает (решение шага 252). `null` — первое окно не прошло.
   */
  eventLoop: EventLoopLag | null;
}
