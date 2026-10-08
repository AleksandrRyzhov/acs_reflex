import { Badge, Button, Card, Collapse, Divider, Group, Loader, NavLink, Stack, Text, TextInput } from '@mantine/core';
import { UI_MESSAGES, normalizeSearchText, type TerritoryItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { territoriesApi } from '../../api/territories';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { IconChevronDown, IconChevronUp, IconDoor, IconSearch } from '../icons';

const T = UI_MESSAGES.territories;

/** Поиск появляется, когда зон больше, чем помещается без прокрутки. */
const SEARCH_THRESHOLD = 8;

/** Выбранный пункт: номер зоны или псевдо-пункт «Без зоны». */
export type ZoneSelection = number | 'none';

export interface ZoneListProps {
  territories: TerritoryItem[];
  /** Число неразмещённых дверей — бейдж у «Без зоны». */
  unplacedCount: number;
  selected: ZoneSelection | undefined;
}

/** Левая часть экрана «Территории» (шаг 132): зоны, «Без зоны», скрытые зоны. */
export function ZoneList({ territories, unplacedCount, selected }: ZoneListProps) {
  const [search, setSearch] = useState('');
  const query = normalizeSearchText(search);
  // «ё» = «е», без учёта регистра — как поиск сотрудников.
  const visible = query ? territories.filter((zone) => normalizeSearchText(zone.name).includes(query)) : territories;

  return (
    <Card padding="sm">
      <Stack gap="xs">
        <Text fw={600} px={4}>
          {T.zonesTitle}
        </Text>

        {territories.length > SEARCH_THRESHOLD && (
          <TextInput
            placeholder={T.search}
            aria-label={T.search}
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        )}

        <Stack gap={2}>
          {visible.map((zone) => (
            <NavLink
              key={zone.id}
              label={zone.name}
              active={selected === zone.id}
              renderRoot={(props) => <Link {...props} to="/territories" search={{ zone: zone.id }} />}
              rightSection={<DoorCountBadge count={zone.deviceCount} color="gray" />}
            />
          ))}
          {visible.length === 0 && (
            <Text size="sm" c="dimmed" px={4} py={6}>
              {T.nothingFound}
            </Text>
          )}
        </Stack>

        <Divider />

        <NavLink
          label={T.noZone}
          active={selected === 'none'}
          renderRoot={(props) => <Link {...props} to="/territories" search={{ zone: 'none' }} />}
          rightSection={<DoorCountBadge count={unplacedCount} color={unplacedCount > 0 ? 'orange' : 'gray'} />}
        />

        <HiddenZones />
      </Stack>
    </Card>
  );
}

function DoorCountBadge({ count, color }: { count: number; color: string }) {
  return (
    <Badge color={color} leftSection={<IconDoor size={12} />} aria-label={T.doorCount(count)} title={T.doorCount(count)}>
      {count}
    </Badge>
  );
}

/**
 * «Скрытые зоны» под списком. Список грузится только при раскрытии: он нужен
 * редко, а экран открывают часто. Число в кнопке — когда список уже загружен.
 */
export function HiddenZones() {
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);

  const hidden = useQuery({
    queryKey: queryKeys.territories.hidden,
    queryFn: () => territoriesApi.list(true),
    enabled: opened,
  });

  const restore = useMutation({
    mutationFn: (id: number) => territoriesApi.restore(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
      notify.success(T.restored);
    },
  });

  return (
    <Stack gap={4}>
      <Button
        variant="subtle"
        color="gray"
        size="compact-sm"
        justify="space-between"
        rightSection={opened ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
        aria-expanded={opened}
        onClick={() => setOpened((value) => !value)}
      >
        {hidden.data ? T.hiddenZonesCount(hidden.data.length) : T.hiddenZones}
      </Button>
      <Collapse expanded={opened}>
        <Stack gap={2} px={4} pb={4}>
          {hidden.isPending && opened && <Loader size="xs" />}
          {hidden.data?.length === 0 && (
            <Text size="sm" c="dimmed">
              {T.hiddenEmpty}
            </Text>
          )}
          {hidden.data?.map((zone) => (
            <Group key={zone.id} justify="space-between" wrap="nowrap" gap="xs">
              <Text size="sm" c="dimmed" truncate>
                {zone.name}
              </Text>
              <GatedButton
                permission="territories.manage"
                size="compact-sm"
                variant="subtle"
                loading={restore.isPending && restore.variables === zone.id}
                onClick={() => restore.mutate(zone.id)}
              >
                {T.restore}
              </GatedButton>
            </Group>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}
