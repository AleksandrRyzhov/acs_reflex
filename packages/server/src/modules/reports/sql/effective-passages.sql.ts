import { PASSAGE_CODES } from '@reflex/shared';
import { Prisma } from '../../../../generated/prisma/client';

export interface PassageScope {
  /** Источник строк — `eventsSourceSql(includeArchive)` (ADR-0047, п. 16); `FROM events` здесь не пишется. */
  readonly source: Prisma.Sql;
  /** [from, to) — UTC-моменты; границы дня считает вызывающий (часовой пояс сервера). */
  readonly from: Date;
  readonly to: Date;
  readonly personaIds?: readonly string[];
  /** Уже раскрытые с поддеревьями (`DepartmentsRepository.findSubtreeIdsMany`). Подразделение — на момент прохода. */
  readonly departmentIds?: readonly string[];
  /** Зона — откуда ИЛИ куда. */
  readonly territoryIds?: readonly number[];
  readonly deviceIds?: readonly string[];
}

// Коды «доступ разрешён» по каталогу — один раз при загрузке модуля.
const PASSAGE_CODES_SQL = Prisma.join(PASSAGE_CODES.map(({ major, minor }) => Prisma.sql`(${major}, ${minor})`));

/**
 * Passages that took place (ADR-0029, п. 3): a terminal row with a persona,
 * a «passage» code of the catalog, and no `abandoned` outcome of the door
 * sensor. A subquery for the callers' own WITH/FROM — never filter passage
 * codes anywhere else. Columns: occurred_at, id, device_id, serial_no,
 * persona_id, department_id, from_territory_id, to_territory_id, major, minor,
 * outcome ('confirmed' | NULL), persona_name_snapshot, department_name_snapshot,
 * device_name_snapshot.
 *
 * Пустой список в области — «ничего не подходит», `undefined` — без ограничения.
 * Период стоит прямо на `e.occurred_at`: иначе Postgres читает все партиции.
 */
export function effectivePassagesSql(scope: PassageScope): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`e.occurred_at >= ${scope.from}`,
    Prisma.sql`e.occurred_at < ${scope.to}`,
    Prisma.sql`e.type IS NULL`,
    Prisma.sql`e.persona_id IS NOT NULL`,
    Prisma.sql`(e.major, e.minor) IN (${PASSAGE_CODES_SQL})`,
    Prisma.sql`o.outcome IS DISTINCT FROM 'abandoned'`,
  ];
  const narrow = <T>(ids: readonly T[] | undefined, condition: (ids: T[]) => Prisma.Sql): void => {
    if (ids === undefined) return;
    conditions.push(ids.length === 0 ? Prisma.sql`FALSE` : condition([...ids]));
  };
  narrow(scope.personaIds, (ids) => Prisma.sql`e.persona_id = ANY(${ids}::uuid[])`);
  narrow(scope.departmentIds, (ids) => Prisma.sql`e.department_id = ANY(${ids}::uuid[])`);
  narrow(
    scope.territoryIds,
    (ids) => Prisma.sql`(e.from_territory_id = ANY(${ids}::int[]) OR e.to_territory_id = ANY(${ids}::int[]))`,
  );
  narrow(scope.deviceIds, (ids) => Prisma.sql`e.device_id = ANY(${ids}::uuid[])`);
  return Prisma.sql`SELECT e.occurred_at, e.id, e.device_id, e.serial_no, e.persona_id, e.department_id,
      e.from_territory_id, e.to_territory_id, e.major, e.minor, o.outcome AS outcome,
      e.persona_name_snapshot, e.department_name_snapshot, e.device_name_snapshot
    FROM ${scope.source} e
    LEFT JOIN passage_outcomes o
      ON o.occurred_at = e.occurred_at AND o.device_id = e.device_id AND o.serial_no = e.serial_no
    WHERE ${Prisma.join(conditions, ' AND ')}`;
}
