/** Токен DI интервала heartbeat — тест подменяет его через `overrideProvider`, чтобы не ждать 25 секунд. */
export const SSE_HEARTBEAT_INTERVAL_MS = 'SSE_HEARTBEAT_INTERVAL_MS';

/** Прокси и браузеры рвут «молчащее» соединение раньше — 25 с с запасом укладываются в типичный таймаут в 60 с. */
export const DEFAULT_SSE_HEARTBEAT_INTERVAL_MS = 25_000;

/** Токен DI интервала polling'а outbox — тест подменяет его, чтобы не ждать 500 мс. */
export const SSE_OUTBOX_POLL_INTERVAL_MS = 'SSE_OUTBOX_POLL_INTERVAL_MS';

/** См. docs/plan/steps/039-outbox-dispatcher.md: polling закрывает окно между poke() и гарантирует доставку. */
export const DEFAULT_SSE_OUTBOX_POLL_INTERVAL_MS = 500;

/** Разумный лимит пачки — очередь на Pi с 1–7 пользователями не должна расти, но и не гнать всё разом одним запросом. */
export const SSE_OUTBOX_BATCH_SIZE = 200;
