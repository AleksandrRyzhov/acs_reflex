import { EVENT_KINDS, EXIT_BUTTON_PRESSED_KIND, type EventKind } from '../events/kinds';
import type { PlacementDirection } from '../schemas/territory';

/** Размещение двери, как его читает приём событий (колонки `devices`, ADR-0025, п. 4). */
export interface PlacementForMovement {
  /** Зона двери; `null` — не размещена. */
  territoryId: number | null;
  /** Вторая сторона; `null` — снаружи. */
  outerTerritoryId: number | null;
  terminalDirection: PlacementDirection | null;
  buttonDirection: PlacementDirection | null;
}

/** Откуда и куда; `null` у одной стороны — снаружи. */
export interface Movement {
  from: number | null;
  to: number | null;
}

/**
 * Направление события терминала по размещению двери (ADR-0025, п. 5).
 * Проход и отказ — по направлению терминала; «нажата кнопка выхода» — по
 * направлению кнопки. Остальные виды («отпущена», «кнопка не открыла дверь»,
 * удалённое открытие, дверь, тревоги) направления не имеют.
 *
 * `null` — у события нет направления.
 */
export function eventMovement(kind: EventKind, placement: PlacementForMovement | null): Movement | null {
  if (placement === null || placement.territoryId === null) return null;

  const { category } = EVENT_KINDS[kind];
  const direction =
    category === 'passage' || category === 'denied'
      ? placement.terminalDirection
      : kind === EXIT_BUTTON_PRESSED_KIND
        ? placement.buttonDirection
        : null;

  if (direction === null) return null;
  return direction === 'in'
    ? { from: placement.outerTerritoryId, to: placement.territoryId }
    : { from: placement.territoryId, to: placement.outerTerritoryId };
}
