/** DI-токен интервалов и пределов маршрутизатора (план, «Эксплуатация»: константы с DI-токенами). */
export const NOTIFICATION_ROUTER_SETTINGS = Symbol('NOTIFICATION_ROUTER_SETTINGS');

/** DI-токен часового пояса сообщений: время в сообщении — по часам сервера. */
export const NOTIFICATION_TIME_ZONE = Symbol('NOTIFICATION_TIME_ZONE');

export interface NotificationRouterSettings {
  /** Доменные события копятся и обрабатываются пакетом раз в это время. */
  readonly batchMs: number;
  /** Индекс правил перечитывается не чаще. */
  readonly indexReloadMs: number;
  /** Доступ на двери «по датчику» ждёт итога не дольше — потом забывается. */
  readonly doorOutcomeWaitMs: number;
  /** Событие старше этого к моменту обработки — не отдельным сообщением, а сводкой «за время без связи». */
  readonly staleAfterMs: number;
  /** Сводка старых событий уходит через это время после первого из них. */
  readonly staleFlushMs: number;
  /** Событие старше этого — «с опозданием». */
  readonly lateAfterMs: number;
  /** Сколько последних строк помнит отсечка повторов. */
  readonly dedupSize: number;
  /** Сколько ждать файл кадра (он приходит потоком отдельно от строки). */
  readonly photoWaitMs: number;
  readonly photoPollMs: number;
  /** Таймер сводок и ожиданий. */
  readonly tickMs: number;
  /** Всплеск: больше `burstThreshold` сообщений правила за `burstWindowMs` в один чат — сводка. */
  readonly burstThreshold: number;
  readonly burstWindowMs: number;
  readonly burstMaxLines: number;
  /** Шаг 168: столько после старта сервера «не на связи» не сообщается — все подключаются заново. */
  readonly startupQuietMs: number;
  /** Проблемы сервера проверяются раз в это время. */
  readonly healthIntervalMs: number;
  /** Проблема, вернувшаяся раньше этого после устранения, — без сообщения. */
  readonly healthRepeatQuietMs: number;
  /** Эвакуационный список не построился за это время — уходит текст с числом людей. */
  readonly evacuationTimeoutMs: number;
}

export const DEFAULT_NOTIFICATION_ROUTER_SETTINGS: NotificationRouterSettings = {
  batchMs: 500,
  indexReloadMs: 1_000,
  doorOutcomeWaitMs: 10 * 60_000,
  staleAfterMs: 6 * 3_600_000,
  staleFlushMs: 30_000,
  lateAfterMs: 2 * 60_000,
  dedupSize: 10_000,
  photoWaitMs: 5_000,
  photoPollMs: 250,
  tickMs: 1_000,
  burstThreshold: 5,
  burstWindowMs: 60_000,
  burstMaxLines: 30,
  startupQuietMs: 2 * 60_000,
  healthIntervalMs: 60_000,
  healthRepeatQuietMs: 30 * 60_000,
  evacuationTimeoutMs: 10_000,
};
