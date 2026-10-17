/**
 * Журнал отправки (шаг 162): последние 500 записей в памяти сервера, на SD
 * ничего не пишется. `GET /notifications/log`.
 */

/** Каналы доставки. Почта — с шага 170 (до него записи «канал не настроен»). */
export const DELIVERY_CHANNELS = ['telegram', 'email'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];

/** Откуда сообщение: правило события, рассылка отчёта, система (ответы бота, сводки), проверка связи. */
export const DELIVERY_SOURCE_KINDS = ['rule', 'delivery', 'system', 'test'] as const;
export type DeliverySourceKind = (typeof DELIVERY_SOURCE_KINDS)[number];

/**
 * Итог попытки:
 * - `sent` — доставлено;
 * - `retrying` — не вышло, будет повтор;
 * - `dropped` — выброшено без отправки (получатель не активен, канал не настроен, перегрузка, остановка сервера);
 * - `failed` — канал отказал окончательно или повторы исчерпаны.
 */
export const DELIVERY_OUTCOMES = ['sent', 'retrying', 'dropped', 'failed'] as const;
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

/**
 * Код причины в записи журнала: свои причины очереди или код канала (`403`,
 * `429`, `network`, `timeout`…). Ни текстов сообщений, ни адресов.
 */
export type DeliveryErrorCode =
  | 'recipientInactive'
  | 'channelNotConfigured'
  | 'channelOff'
  | 'channelUnavailable'
  | 'overflow'
  | 'overloaded'
  | 'recipientGone'
  | 'shutdown'
  /** Событие совпало с несколькими правилами одного получателя: ушло одно сообщение (шаг 164). */
  | 'duplicate'
  /** Доступ на двери «по датчику» не получил итога за 10 минут — не отправлен (шаг 164). */
  | 'noDoorOutcome'
  /** Отчёт по расписанию отложен: часы сервера не подтверждены (шаг 166). */
  | 'clockUntrusted'
  | (string & {});

export interface DeliveryRecord {
  /** ISO-момент записи. */
  readonly at: string;
  /** `null` — ответ бота чату, который не стал получателем. */
  readonly recipientId: string | null;
  readonly recipientName: string;
  /** `null` — получатель не найден, канал неизвестен. */
  readonly channel: DeliveryChannel | null;
  readonly source: { readonly kind: DeliverySourceKind; readonly id: string | null; readonly label: string };
  readonly outcome: DeliveryOutcome;
  readonly errorCode: DeliveryErrorCode | null;
  /** `content.title`, не длиннее 80 символов. */
  readonly title: string;
}

/** Счётчики канала с запуска сервера; `queued` — ждут отправки сейчас. */
export interface ChannelDeliveryStats {
  readonly channel: DeliveryChannel;
  readonly sent: number;
  readonly failed: number;
  readonly dropped: number;
  readonly queued: number;
}

export interface DeliveryStats {
  /** Все ждущие сообщения, в том числе тех получателей, чей канал ещё не прочитан. */
  readonly queued: number;
  readonly channels: readonly ChannelDeliveryStats[];
}

/** `GET /notifications/log`: новые сверху. */
export interface DeliveryLogResponse {
  readonly records: readonly DeliveryRecord[];
  readonly stats: DeliveryStats;
}

/**
 * Состояние канала доставки (шаг 188; ADR-0035, п. 8): нет ли связи, сколько
 * ждёт, когда следующая проверка. `GET /notifications/channels`, ответ
 * `POST /notifications/channels/:channel/retry`. Время — ISO, `null` — нечего показать.
 */
export interface DeliveryChannelState {
  readonly channel: DeliveryChannel;
  /** ok — на связи; paused — нет связи, ждёт проверки; off — канал выключен или не настроен. */
  readonly state: 'ok' | 'paused' | 'off';
  /** С какого момента нет связи. */
  readonly since: string | null;
  /** Следующая проверка связи. */
  readonly nextAttemptAt: string | null;
  /** Код канала последней неудачи, как в журнале; только у `paused`. */
  readonly lastErrorCode: string | null;
  /** Ждут отправки в канале. */
  readonly queued: number;
  /** `createdAt` самого старого ждущего. */
  readonly oldestQueuedAt: string | null;
}
