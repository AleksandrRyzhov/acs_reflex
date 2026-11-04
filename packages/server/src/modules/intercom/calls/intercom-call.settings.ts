/** Сроки вызова (шаг 215). Токен DI — тесты ужимают ожидание и растягивают набор, а не ждут минуту. */
export interface IntercomCallSettings {
  /** `ringing` дольше — пропущенный `noAnswer` и `reject(408)`. Боевое значение 130 с. */
  readonly ringTimeoutMs: number;
  /**
   * Пауза после INVITE до поиска номера. В бою 0. Тест ставит десятки миллисекунд,
   * чтобы CANCEL до `180` и ответ в момент отмены случались стабильно.
   */
  readonly admitDelayMs: number;
}

export const INTERCOM_CALL_SETTINGS = Symbol('INTERCOM_CALL_SETTINGS');

export const DEFAULT_INTERCOM_CALL_SETTINGS: IntercomCallSettings = {
  ringTimeoutMs: 130_000,
  admitDelayMs: 0,
};
