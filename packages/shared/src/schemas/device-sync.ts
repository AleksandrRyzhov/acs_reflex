/**
 * Статус синхронизации устройства и сотрудника на устройствах (шаг 118,
 * stage2-devices.md, «Синхронизация на терминал»).
 */

/** Ошибка — в том же виде, что ошибка API: код и готовый текст с сервера. */
export interface SyncErrorView {
  code: string;
  message: string;
}

/**
 * Что сейчас расходится между системой и терминалом — по фазам раунда
 * (ADR-0019, «Раунд и его план»). Считается сверкой в момент запроса, а не
 * берётся из прошлого раунда: после изменения оператора очередь видна сразу.
 */
export interface DeviceSyncQueue {
  /** Людей удалить с терминала (фаза 1). */
  deletes: number;
  /** Шаблонов доступа записать — недельный план и шаблон (фаза 3). */
  templates: number;
  /** Людей, уже записанных на терминал, переписать: ФИО, срок, группа, пин (фаза 4). */
  changes: number;
  /** Людей добавить на терминал (фаза 4). */
  additions: number;
  /** Людей, чьи карты переписать (фаза 5). */
  cards: number;
  /** Людей, чьё лицо записать или снять (фаза 6); `null` — терминал не держит лица. */
  faces: number | null;
  /** Шаблонов выключить — у группы больше нет этого устройства (фаза 7). */
  retire: number;
  /**
   * Людей ждут после отказа терминала: конфликт (повтор через 30 с) или
   * недопустимые данные (повтор после их изменения). В фазах выше не считаются.
   */
  waiting: number;
}

/** Сотрудник, которого терминал не принял (`device_personas.error_*`). */
export interface DeviceSyncFailure {
  personaId: string;
  /** ФИО в именительном падеже. */
  fio: string;
  /** Сотрудник удалён — его стирают с терминала. */
  deleted: boolean;
  error: SyncErrorView;
  /** `conflict` — повтор после `retryAt`; `data` — после изменения данных сотрудника. */
  errorClass: 'data' | 'conflict';
  retryAt: string | null;
  updatedAt: string;
}

/**
 * Глубокая сверка устройства (шаг 117): `queued` — запрошена и ждёт слота
 * раунда устройства, `running` — идёт; `null` — не запрошена.
 */
export type DeepReconcileState = 'queued' | 'running';

/** `GET /devices/:id/sync`. */
export interface DeviceSyncOverview {
  deviceId: string;
  /** Идёт раунд синхронизации. */
  running: boolean;
  /** Операций текущего раунда: сделано из всего; `null` — раунд не идёт. */
  progress: { done: number; total: number } | null;
  /** Конец последнего раунда; `null` — раундов не было с запуска сервера. */
  lastRoundAt: string | null;
  deep: DeepReconcileState | null;
  /**
   * Ошибки уровня устройства: кончились номера шаблонов, терминал не сообщил
   * лимиты, переполнен (такой вид работы стоит на паузе).
   */
  errors: SyncErrorView[];
  /**
   * `null` — очередь не считается: устройство не принято или терминал не
   * сообщил лимиты, без которых нельзя собрать запись о человеке.
   */
  queue: DeviceSyncQueue | null;
  /** Первые `DEVICE_SYNC_FAILURES_LIMIT` отказов, новые сверху. */
  failures: DeviceSyncFailure[];
  /** Всего сотрудников с отказом — может быть больше, чем в `failures`. */
  failuresTotal: number;
}

/** Сколько отказов отдаёт `GET /devices/:id/sync`: список на странице, а не выгрузка. */
export const DEVICE_SYNC_FAILURES_LIMIT = 100;

/**
 * Сотрудник на одном устройстве (`GET /personas/:id/devices`):
 * - `synced`   — на терминале ровно то, что должно быть;
 * - `pending`  — ждёт записи, изменения или удаления;
 * - `failed`   — терминал отказал (причина — в `error`);
 * - `inactive` — устройство сейчас не синхронизируется: не принято, в
 *                карантине или терминал не сообщил лимиты.
 */
export const PERSONA_DEVICE_SYNC_STATES = ['synced', 'pending', 'failed', 'inactive'] as const;
export type PersonaDeviceSyncState = (typeof PERSONA_DEVICE_SYNC_STATES)[number];

/** Что ждёт сотрудника на устройстве при `pending`. */
export type PersonaDevicePending = 'add' | 'change' | 'delete';

export interface PersonaDeviceSync {
  deviceId: string;
  deviceName: string;
  state: PersonaDeviceSyncState;
  pending: PersonaDevicePending | null;
  error: SyncErrorView | null;
}
