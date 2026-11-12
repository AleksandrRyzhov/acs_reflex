import { EVENT_KINDS, isUnknownEventKind, type EventKind, type EventKindCategory } from '@reflex/shared';
import { Prisma } from '../../../../generated/prisma/client';
import type { PassageScope } from './effective-passages.sql';

// Виды каждой категории по каталогу видов — один раз при загрузке модуля. Без
// `*.unknown`: событие неизвестного кода в отчёт не попадает (его смысла никто не знает).
const KINDS_BY_CATEGORY = new Map<EventKindCategory, Prisma.Sql[]>();
for (const kind of Object.keys(EVENT_KINDS) as EventKind[]) {
  if (isUnknownEventKind(kind)) continue;
  const { category } = EVENT_KINDS[kind];
  const kinds = KINDS_BY_CATEGORY.get(category) ?? [];
  kinds.push(Prisma.sql`${kind}`);
  KINDS_BY_CATEGORY.set(category, kinds);
}

/** «Доступ разрешён» сюда не передаётся — только `effectivePassagesSql`: ошибка компиляции, а не ревью. */
export type TerminalEventCategory = Exclude<EventKindCategory, 'passage'>;

/**
 * Terminal events of the given categories of kinds (step 156): `denied`,
 * `door`, `alarm` for the violations report. Passages are never read here —
 * a passage that took place is `effectivePassagesSql` only (ADR-0029, п. 3).
 * A subquery for the callers' own FROM. Columns: occurred_at, id, device_id,
 * serial_no, persona_id, department_id, from_territory_id, to_territory_id,
 * kind, card_no, employee_no, device_user_name, persona_name_snapshot,
 * department_name_snapshot, device_name_snapshot.
 *
 * Без условия на сотрудника: отказ неизвестной карте и тревога двери человека
 * не знают. Область — та же `PassageScope`, что у проходов: пустой список —
 * «ничего не подходит», `undefined` — без ограничения; подразделение — на
 * момент события (у строки без сотрудника его нет — она отсекается фильтром
 * подразделений). Неизвестный код (`*.unknown`) сюда не попадает.
 */
export function terminalEventsSql(scope: PassageScope, categories: readonly TerminalEventCategory[]): Prisma.Sql {
  const kinds = categories.flatMap((category) => KINDS_BY_CATEGORY.get(category) ?? []);
  const conditions: Prisma.Sql[] = [
    Prisma.sql`e.occurred_at >= ${scope.from}`,
    Prisma.sql`e.occurred_at < ${scope.to}`,
    Prisma.sql`e.type IS NULL`,
    kinds.length === 0 ? Prisma.sql`FALSE` : Prisma.sql`e.kind IN (${Prisma.join(kinds)})`,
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
      e.from_territory_id, e.to_territory_id, e.kind, e.card_no, e.employee_no, e.device_user_name,
      e.persona_name_snapshot, e.department_name_snapshot, e.device_name_snapshot
    FROM ${scope.source} e
    WHERE ${Prisma.join(conditions, ' AND ')}`;
}
