import { Badge, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { IconArrowRight } from '../icons';

export interface MovementBadgeProps {
  /** Откуда и куда; `null` у стороны — снаружи. Сам `movement` `null` — направление не учитывается. */
  movement: { from: string | null; to: string | null } | null;
}

/**
 * Направление прохода: «Снаружи → Офис» (ADR-0025). Один компонент на экран
 * «Территории» и строки журнала (шаг 135).
 */
export function MovementBadge({ movement }: MovementBadgeProps) {
  if (movement === null) {
    return (
      <Text size="sm" c="dimmed">
        {UI_MESSAGES.territories.notCounted}
      </Text>
    );
  }
  return (
    <Badge variant="light" leftSection={<IconArrowRight size={12} />}>
      {UI_MESSAGES.territories.movement(movement.from, movement.to)}
    </Badge>
  );
}
