/** Токен DI интервала heartbeat — тест подменяет его через `overrideProvider`, чтобы не ждать 25 секунд. */
export const SSE_HEARTBEAT_INTERVAL_MS = 'SSE_HEARTBEAT_INTERVAL_MS';

/** Прокси и браузеры рвут «молчащее» соединение раньше — 25 с с запасом укладываются в типичный таймаут в 60 с. */
export const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 25_000;
