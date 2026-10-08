import { describeAccessEvent, EXIT_BUTTON_PRESSED_CODE } from '../events/access-catalog';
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
 * направлению кнопки. Остальные коды («отпущена», «кнопка не открыла дверь»,
 * удалённое открытие, дверь, тревоги) направления не имеют.
 *
 * `null` — у события нет направления.
 */
export function eventMovement(major: number, minor: number, placement: PlacementForMovement | null): Movement | null {
  if (placement === null || placement.territoryId === null) return null;

  const category = describeAccessEvent(major, minor).category;
  const isButton = major === EXIT_BUTTON_PRESSED_CODE.major && minor === EXIT_BUTTON_PRESSED_CODE.minor;
  const direction =
    category === 'passage' || category === 'denied'
      ? placement.terminalDirection
      : isButton
        ? placement.buttonDirection
        : null;

  if (direction === null) return null;
  return direction === 'in'
    ? { from: placement.outerTerritoryId, to: placement.territoryId }
    : { from: placement.territoryId, to: placement.outerTerritoryId };
}
