import { Badge, Text, type MantineSize } from '@mantine/core';
import { UI_MESSAGES, type DevicePlacement, type TerritoryMovement, type TerritoryRef } from '@reflex/shared';
import { IconArrowRight } from '../icons';

/**
 * Откуда и куда ведёт источник прохода; `null` — не учитывается или дверь не
 * размещена (ADR-0025, п. 5). Экран «Территории» и карточка устройства (шаг 133).
 */
export function placementMovement(
  placement: DevicePlacement | null,
  source: 'terminalDirection' | 'buttonDirection',
): MovementBadgeProps['movement'] {
  if (placement === null || placement[source] === null) return null;
  const zone = placement.territory.name;
  const outer = placement.outer?.name ?? null;
  return placement[source] === 'in' ? { from: outer, to: zone } : { from: zone, to: outer };
}

/** Имя зоны события; скрытая — с пометкой: проход был, а зоны в списке уже нет (шаг 135). */
function zoneName(zone: TerritoryRef | null): string | null {
  if (zone === null) return null;
  return zone.deleted ? UI_MESSAGES.territories.hiddenZoneName(zone.name) : zone.name;
}

/** Направление записанного события (журнал, фотоконтроль) — в подписи бейджа. */
export function recordedMovement(movement: TerritoryMovement): NonNullable<MovementBadgeProps['movement']> {
  return { from: zoneName(movement.from), to: zoneName(movement.to) };
}

export interface MovementBadgeProps {
  /** Откуда и куда; `null` у стороны — снаружи. Сам `movement` `null` — направление не учитывается. */
  movement: { from: string | null; to: string | null } | null;
  /** Переносить текст, а не обрезать: для узкого блока (карточка устройства, шаг 133). */
  wrap?: boolean;
  size?: MantineSize;
  /** `gray` — отказ в журнале: направление попытки, а не проход (шаг 135). */
  color?: string;
}

/**
 * Направление прохода: «Снаружи → Офис» (ADR-0025). Один компонент на экран
 * «Территории» и строки журнала (шаг 135).
 */
export function MovementBadge({ movement, wrap = false, size, color }: MovementBadgeProps) {
  if (movement === null) {
    return (
      <Text size="sm" c="dimmed">
        {UI_MESSAGES.territories.notCounted}
      </Text>
    );
  }
  return (
    <Badge
      variant="light"
      size={size}
      color={color}
      leftSection={<IconArrowRight size={12} />}
      classNames={wrap ? { root: 'rx-badge-wrap', label: 'rx-badge-wrap-label' } : undefined}
    >
      {UI_MESSAGES.territories.movement(movement.from, movement.to)}
    </Badge>
  );
}
