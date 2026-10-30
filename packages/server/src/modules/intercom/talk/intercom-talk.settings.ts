/** Сроки и объёмы разговора (шаг 176). Токен DI — тесты ужимают сроки, а не ждут секундами. */
export interface IntercomTalkSettings {
  /** Нет кусков звука дольше — разговор закрывается (`silence`). */
  readonly silenceMs: number;
  /**
   * Предел разговора сверху. Свой предел терминала (`talkTime`,
   * `device_capabilities.talk_time_seconds`) — меньше или равен: у
   * F-KD-3323PMC 90 с при допустимых 30–300 (разведка 173).
   */
  readonly maxTalkMs: number;
  /** Как часто проверяются тишина и предел. */
  readonly tickMs: number;
  /** Запас звука перед первой отправкой на терминал (разведка 173, Д5). */
  readonly prebufferMs: number;
  /** Очередь затора к терминалу не больше — старое выбрасывается. */
  readonly maxQueuedMs: number;
  /** Соединение с терминалом для звука и вызов digest — не дольше. */
  readonly connectTimeoutMs: number;
}

export const INTERCOM_TALK_SETTINGS = 'INTERCOM_TALK_SETTINGS';

export const DEFAULT_INTERCOM_TALK_SETTINGS: IntercomTalkSettings = {
  silenceMs: 10_000,
  maxTalkMs: 300_000,
  tickMs: 500,
  prebufferMs: 300,
  maxQueuedMs: 1_000,
  connectTimeoutMs: 5_000,
};

/** µ-law 8 кГц — байт на отсчёт. */
export const TALK_BYTES_PER_SECOND = 8_000;

/**
 * Запас `Content-Length` сверх предела разговора: объявить больше и оборвать
 * раньше терминал разрешает (Д5), а больше объявленного не уйдёт.
 */
export const TALK_DECLARED_SPARE_SECONDS = 30;
