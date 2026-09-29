/** Токен DI периода поддержания партиций `events` — тест подменяет его, чтобы не ждать реальные сутки. */
export const EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS = 'EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS';

/**
 * Раз в сутки, не чаще: создание/удаление партиций — DDL, а не обычный
 * запрос (CLAUDE.md, «Целевое железо» — операции с записью на SD дороги,
 * DDL к тому же блокирует каталог). Партиций создаётся с запасом
 * (см. EVENTS_PARTITION_LOOKAHEAD_MONTHS) именно чтобы раз в сутки было
 * достаточно часто.
 */
export const DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60_000;

/**
 * На сколько месяцев вперёд от текущего должны существовать партиции
 * (0 — текущий месяц). Минимум 1 требует задание шага 42 («лучше на два»
 * — берём 2: суточный таймер и разовый сбой (сервер не поднимался пару
 * дней) не должны съесть весь запас день в день с полуночью 1-го числа,
 * когда отсутствие партиции роняет запись событий на проходной).
 */
export const EVENTS_PARTITION_LOOKAHEAD_MONTHS = 2;

/** Токен DI срока хранения партиций в днях — тест подменяет его вместо чтения EVENTS_RETENTION_DAYS из окружения. */
export const EVENTS_RETENTION_DAYS = 'EVENTS_RETENTION_DAYS';

/**
 * Токен DI срока хранения партиций `access_events` в днях; 0 — бессрочно
 * (требование Т10, ADR-0015). Отдельный от EVENTS_RETENTION_DAYS: журнал
 * аудита и журнал проходов хранятся по разным правилам.
 */
export const ACCESS_EVENTS_RETENTION_DAYS = 'ACCESS_EVENTS_RETENTION_DAYS';
