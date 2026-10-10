import { DEFAULT_SSE_HEARTBEAT_INTERVAL_MS } from '@reflex/shared';

/** Токен DI интервала heartbeat — тест подменяет его через `overrideProvider`, чтобы не ждать 25 секунд. */
export const SSE_HEARTBEAT_INTERVAL_MS = 'SSE_HEARTBEAT_INTERVAL_MS';

/**
 * Значение по умолчанию — из `shared` (ADR-0007): клиентский watchdog
 * считает свой порог кратным этому же числу, дублировать его здесь
 * означало бы риск разъехаться при правке одной константы без другой.
 */
export { DEFAULT_SSE_HEARTBEAT_INTERVAL_MS };

/** Токен DI интервала polling'а outbox — тест подменяет его, чтобы не ждать 500 мс. */
export const SSE_OUTBOX_POLL_INTERVAL_MS = 'SSE_OUTBOX_POLL_INTERVAL_MS';

/** См. docs/plan/steps/039-outbox-dispatcher.md: polling закрывает окно между poke() и гарантирует доставку. */
export const DEFAULT_SSE_OUTBOX_POLL_INTERVAL_MS = 500;

/** Разумный лимит пачки — очередь на Pi с 1–7 пользователями не должна расти, но и не гнать всё разом одним запросом. */
export const SSE_OUTBOX_BATCH_SIZE = 200;

/**
 * Сколько ждать запись с номером меньше курсора (OutboxDispatcher, «пропуски»):
 * id выдаётся при вставке, а видна запись после коммита. Дольше самой длинной
 * транзакции (массовые операции — 60 с): номер, не появившийся за это время,
 * сгорел в откаченной транзакции.
 */
export const SSE_OUTBOX_HOLE_WAIT_MS = 90_000;

/**
 * Больше пропусков разом не отслеживается: обычный пропуск — один-два номера
 * параллельных транзакций, тысячи — не гонка (восстановленная база), и
 * перебирать их каждые полсекунды незачем.
 */
export const SSE_OUTBOX_MAX_HOLES = 100;

/**
 * Сколько пропущенных событий ещё можно докатить клиенту при reconnect
 * (шаг 40). Больше — не подряд применяемых invalidateQueries, а сигнал
 * sse.resyncRequired: клиент, отсутствовавший так долго, эффективнее
 * перечитать данные целиком, чем применить сотни точечных инвалидаций.
 */
export const SSE_REPLAY_LIMIT = 500;

/**
 * Возраст, по достижении которого запись `event_outbox` можно удалить.
 *
 * Записи больше не стираются сразу после рассылки (см. OutboxDispatcher):
 * они остаются недолгое время как источник догона по Last-Event-ID.
 * Несколько минут с запасом покрывают типичный обрыв Wi-Fi/перезапуск
 * сервера, не превращая маленькую очередь в постоянно растущую таблицу.
 */
export const SSE_OUTBOX_RETENTION_MS = 5 * 60_000;

/** Токен DI окна троттлинга транзитных кадров — тест подменяет его, чтобы не ждать секунду. */
export const SSE_TRANSIENT_THROTTLE_MS = 'SSE_TRANSIENT_THROTTLE_MS';

/**
 * Не чаще одного транзитного кадра в секунду на ключ (stage2-devices.md,
 * «Транзитный SSE»): каждый кадр — инвалидация и перезапрос во всех вкладках,
 * а человеку на экране чаще раза в секунду обновление не нужно.
 */
export const DEFAULT_SSE_TRANSIENT_THROTTLE_MS = 1_000;

/** Токен DI периода очистки устаревших записей outbox — тест подменяет его, чтобы не ждать реальный интервал. */
export const SSE_OUTBOX_CLEANUP_INTERVAL_MS = 'SSE_OUTBOX_CLEANUP_INTERVAL_MS';

/** Чистка раз в минуту — запись всё равно живёт ещё SSE_OUTBOX_RETENTION_MS, лишняя частота даёт только лишние SQL. */
export const DEFAULT_SSE_OUTBOX_CLEANUP_INTERVAL_MS = 60_000;
