import { Badge, Group, Paper, SimpleGrid, Skeleton, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, type PresenceZone } from '@reflex/shared';

const T = UI_MESSAGES.presence;

const TILE_COLS = { base: 2, sm: 3, lg: 6 };

export interface ZoneTilesProps {
  zones: readonly PresenceZone[];
  total: number;
  /** Номер выбранной зоны; `undefined` — «Все зоны». */
  selected: number | undefined;
  onSelect: (zone: number | undefined) => void;
}

/**
 * Плашки зон табло (шаг 146): «Все зоны» с общим числом, дальше зоны в
 * порядке ответа (по убыванию числа). Выбранная — рамка `brand` и `aria-pressed`.
 */
export function ZoneTiles({ zones, total, selected, onSelect }: ZoneTilesProps) {
  return (
    <SimpleGrid cols={TILE_COLS} spacing="sm">
      <ZoneTile name={T.allZones} count={total} hidden={false} selected={selected === undefined} onClick={() => onSelect(undefined)} />
      {zones.map((zone) => (
        <ZoneTile
          key={zone.territoryId}
          name={zone.name}
          count={zone.count}
          hidden={zone.deleted}
          selected={selected === zone.territoryId}
          onClick={() => onSelect(zone.territoryId)}
        />
      ))}
    </SimpleGrid>
  );
}

function ZoneTile({
  name,
  count,
  hidden,
  selected,
  onClick,
}: {
  name: string;
  count: number;
  hidden: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton aria-pressed={selected} onClick={onClick} className="rx-zone-tile">
      <Paper withBorder p="sm" h="100%" data-selected={selected || undefined}>
        <Group gap={6} wrap="nowrap" justify="space-between">
          <Tooltip label={name} openDelay={400}>
            <Text size="sm" c="dimmed" truncate>
              {name}
            </Text>
          </Tooltip>
          {hidden && (
            <Badge size="xs" color="gray" style={{ flexShrink: 0 }}>
              {T.hiddenZone}
            </Badge>
          )}
        </Group>
        <Text fz={28} fw={700} lh={1.2}>
          {count.toLocaleString('ru-RU')}
        </Text>
      </Paper>
    </UnstyledButton>
  );
}

export function ZoneTilesSkeleton() {
  return (
    <SimpleGrid cols={TILE_COLS} spacing="sm">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} h={74} radius="lg" />
      ))}
    </SimpleGrid>
  );
}
