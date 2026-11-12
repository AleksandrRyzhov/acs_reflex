import { Prisma } from '../../../generated/prisma/client';

/**
 * Колонки журнала `events` (snake_case) — один список на обе таблицы
 * (ADR-0047, п. 16). `UNION ALL` сопоставляет колонки по позиции, а не по
 * имени: перечень явный, а не `*`. Новая колонка `events` — сюда же, иначе
 * чтение с архивом её не увидит; тест сверяет список с `information_schema`.
 */
export const EVENT_COLUMNS = [
  'device_id',
  'serial_no',
  'occurred_at',
  'device_name_snapshot',
  'major',
  'minor',
  'persona_id',
  'department_id',
  'employee_no',
  'device_user_name',
  'card_no',
  'verify_mode',
  'attendance_status',
  'door_no',
  'reader_no',
  'received_at',
  'device_reported_at',
  'type',
  'persona_name_snapshot',
  'department_name_snapshot',
  'actor_user_id',
  'actor_name_snapshot',
  'actor_login_snapshot',
  'ip_address',
  'user_agent',
  'user_id',
  'user_login_snapshot',
  'access_group_id',
  'access_group_name_snapshot',
  'schedule_id',
  'schedule_name_snapshot',
  'summary',
  'affected_count',
  'entity_id',
  'entity_type',
  'id',
  'from_territory_id',
  'to_territory_id',
  'kind',
] as const;

// Имена — константы модуля, не ввод: собираются в SQL один раз.
const COLUMNS_SQL = Prisma.raw(EVENT_COLUMNS.map((column) => `"${column}"`).join(', '));

const EVENTS_ONLY = Prisma.sql`events`;
const EVENTS_WITH_ARCHIVE = Prisma.sql`(SELECT ${COLUMNS_SQL} FROM events UNION ALL SELECT ${COLUMNS_SQL} FROM events_archive)`;

/**
 * Источник строк журнала для `FROM` (ADR-0047, п. 16): `events` или
 * `events` вместе с `events_archive`. Псевдоним (`e`) ставит вызывающий.
 *
 * Условие периода снаружи Postgres переносит в обе ветви `UNION ALL`, и
 * каждая читает только партиции периода: свежий период с архивом не трогает
 * ни одной архивной партиции (проверяется тестом по `EXPLAIN`). SQL отчётов
 * не пишет `FROM events` сам — только через эту функцию.
 */
export function eventsSourceSql(includeArchive: boolean): Prisma.Sql {
  return includeArchive ? EVENTS_WITH_ARCHIVE : EVENTS_ONLY;
}
