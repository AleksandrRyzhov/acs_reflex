import { Prisma } from '../../../../generated/prisma/client';
import { eventsSourceSql } from '../../events/events-source.sql';
import { activePersonasSql } from '../../personas/personas.repository';
import { effectivePassagesSql } from './effective-passages.sql';

/** Глубина поиска последнего прохода (ADR-0029, п. 4): старше — «нет данных», считается снаружи. */
export const PRESENCE_LOOKBACK_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Часы терминала могут убегать вперёд на секунды (шаг 97) — проход «из будущего» не теряется. */
const FUTURE_MARGIN_MS = 5 * 60 * 1000;

export interface PresenceScope {
  readonly now: Date;
  /** Текущее подразделение сотрудника, уже раскрытое с поддеревьями. */
  readonly departmentIds?: readonly string[];
  /** Показывать только эти зоны. */
  readonly territoryIds?: readonly number[];
}

/**
 * Who is inside right now (ADR-0029, п. 4): for every active persona, the last
 * effective passage with a direction over PRESENCE_LOOKBACK_DAYS; inside when
 * its `to_territory_id` is set. The only source for the board, evacuation and
 * Telegram — no state table, no cache (a write per passage wears the SD).
 * Columns: persona_id, department_id, territory_id, since (occurred_at),
 * device_id. Only people inside a zone.
 *
 * Проход без направления (дверь не размещена, строки до шага 134) пропускается,
 * а не обнуляет положение. Фильтры — по текущему подразделению и по зоне, где
 * человек сейчас, поэтому в `effectivePassagesSql` не передаются: там они
 * значили бы «на момент прохода» и «откуда или куда».
 * Пустой список — «ничего не подходит», `undefined` — без ограничения.
 */
export function presenceSql(scope: PresenceScope): Prisma.Sql {
  const passages = effectivePassagesSql({
    // «Сейчас» за 14 дней: архив — месяцы старше прошлого (ADR-0047, п. 12), туда не ходим.
    source: eventsSourceSql(false),
    from: new Date(scope.now.getTime() - PRESENCE_LOOKBACK_DAYS * DAY_MS),
    to: new Date(scope.now.getTime() + FUTURE_MARGIN_MS),
  });
  const conditions: Prisma.Sql[] = [Prisma.sql`last.to_territory_id IS NOT NULL`];
  const narrow = <T>(ids: readonly T[] | undefined, condition: (ids: T[]) => Prisma.Sql): void => {
    if (ids === undefined) return;
    conditions.push(ids.length === 0 ? Prisma.sql`FALSE` : condition([...ids]));
  };
  narrow(scope.departmentIds, (ids) => Prisma.sql`p.department_id = ANY(${ids}::uuid[])`);
  narrow(scope.territoryIds, (ids) => Prisma.sql`last.to_territory_id = ANY(${ids}::int[])`);

  // DISTINCT ON, а не LATERAL по индексу persona_id (шаг 157, 2000 человек): LATERAL — ~140 мс
  // без JIT, но его оценка стоимости включает JIT Postgres (+650 мс); DISTINCT ON с work_mem 16 МБ — ~100 мс.
  return Prisma.sql`SELECT p.id AS persona_id, p.department_id, last.to_territory_id AS territory_id,
      last.occurred_at AS since, last.device_id
    FROM (${activePersonasSql()}) p
    JOIN (
      SELECT DISTINCT ON (e.persona_id) e.persona_id, e.occurred_at, e.device_id, e.to_territory_id
      FROM (${passages}) e
      WHERE NOT (e.from_territory_id IS NULL AND e.to_territory_id IS NULL)
      ORDER BY e.persona_id, e.occurred_at DESC, e.id DESC
    ) last ON last.persona_id = p.id
    WHERE ${Prisma.join(conditions, ' AND ')}`;
}
