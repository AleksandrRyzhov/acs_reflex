import type { TerritoryMovement, TerritoryRef } from '@reflex/shared';

/** Directions of a row as stored in `events` (ADR-0025, п. 5). */
interface MovementColumns {
  fromTerritoryId: number | null;
  toTerritoryId: number | null;
}

/** Zone numbers of the rows — for one `findNamesByIdsIncludingDeleted` per page. */
export function movementTerritoryIds(rows: readonly MovementColumns[]): number[] {
  return rows.flatMap((row) => [row.fromTerritoryId, row.toTerritoryId].filter((id): id is number => id !== null));
}

/**
 * A row's direction with zone names as they are now (ADR-0025, п. 8). A
 * number missing from the table (zones are never deleted, so it should not
 * happen) is shown by its number rather than failing the page.
 */
export function toTerritoryMovement(
  row: MovementColumns,
  names: ReadonlyMap<number, { name: string; deleted: boolean }>,
): TerritoryMovement | null {
  if (row.fromTerritoryId === null && row.toTerritoryId === null) return null;
  const ref = (id: number | null): TerritoryRef | null => {
    if (id === null) return null;
    const found = names.get(id);
    return found ? { id, ...found } : { id, name: `#${id}`, deleted: true };
  };
  return { from: ref(row.fromTerritoryId), to: ref(row.toTerritoryId) };
}
