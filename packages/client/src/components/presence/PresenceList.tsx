import { Anchor, Badge, Group, Paper, Stack, Table, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, type PresencePerson } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { memo, useMemo, useState } from 'react';
import { IconChevronDown, IconChevronUp } from '../icons';
import { formatSince, isOverDay } from './presence-time';

const T = UI_MESSAGES.presence;

type SortKey = 'name' | 'since';
interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

/** Ключ строки: человек и проход — перешёл в другую зону, строка снова «новая». */
export function presenceRowKey(person: PresencePerson): string {
  return `${person.personaId}:${person.since}`;
}

export interface PresenceListProps {
  people: readonly PresencePerson[];
  /** Имя зоны по номеру; колонка «Зона» — только при «Все зоны». */
  zoneNames: ReadonlyMap<number, string> | null;
  fresh: ReadonlySet<string>;
  now: number;
  /** Ссылка на карточку — только при `personas.view`. */
  personaLinks: boolean;
  narrow: boolean;
}

/**
 * Список табло: таблица с сортировкой по ФИО и по времени; узкий экран —
 * карточки, как журнал на телефоне. Новая строка подсвечивается (`fresh`).
 */
export function PresenceList({ people, zoneNames, fresh, now, personaLinks, narrow }: PresenceListProps) {
  const [sort, setSort] = useState<Sort>({ key: 'name', dir: 'asc' });
  const sorted = useMemo(() => sortPeople(people, sort), [people, sort]);
  const toggle = (key: SortKey) =>
    setSort((current) => ({ key, dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc' }));

  if (narrow) {
    return (
      <Stack gap="xs">
        {sorted.map((person) => (
          <PresenceCard
            key={presenceRowKey(person)}
            person={person}
            zoneName={zoneNames?.get(person.territoryId) ?? null}
            fresh={fresh.has(presenceRowKey(person))}
            now={now}
            personaLinks={personaLinks}
          />
        ))}
      </Stack>
    );
  }

  const header = (key: SortKey, label: string) => (
    <UnstyledButton className="rx-sort" data-active={sort.key === key || undefined} onClick={() => toggle(key)}>
      {label}
      {sort.key === key && (sort.dir === 'asc' ? <IconChevronUp size={14} stroke={2.25} /> : <IconChevronDown size={14} stroke={2.25} />)}
    </UnstyledButton>
  );

  return (
    <Table.ScrollContainer minWidth={zoneNames ? 860 : 720} type="native">
      <Table striped highlightOnHover verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{header('name', T.columnPersona)}</Table.Th>
            <Table.Th>{T.columnDepartment}</Table.Th>
            {zoneNames && <Table.Th>{T.columnZone}</Table.Th>}
            <Table.Th>{header('since', T.columnSince)}</Table.Th>
            <Table.Th>{T.columnDoor}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {sorted.map((person) => (
            <PresenceRow
              key={presenceRowKey(person)}
              person={person}
              zoneName={zoneNames ? (zoneNames.get(person.territoryId) ?? UI_MESSAGES.common.emptyValue) : null}
              fresh={fresh.has(presenceRowKey(person))}
              now={now}
              personaLinks={personaLinks}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function sortPeople(people: readonly PresencePerson[], sort: Sort): readonly PresencePerson[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...people].sort((a, b) =>
    sort.key === 'name' ? sign * a.name.localeCompare(b.name, 'ru') : sign * a.since.localeCompare(b.since),
  );
}

interface RowProps {
  person: PresencePerson;
  /** `null` — колонки зоны нет (на карточке — не показывать зону). */
  zoneName: string | null;
  fresh: boolean;
  now: number;
  personaLinks: boolean;
}

/** `memo`: каждые 30 с тикает только время, а SSE-обновление не перерисовывает неизменные строки. */
const PresenceRow = memo(function PresenceRow({ person, zoneName, fresh, now, personaLinks }: RowProps) {
  return (
    <Table.Tr className={fresh ? 'rx-row-fresh' : undefined}>
      <Table.Td>
        <PersonaName person={person} link={personaLinks} />
      </Table.Td>
      <Table.Td>{person.departmentName}</Table.Td>
      {zoneName !== null && <Table.Td>{zoneName}</Table.Td>}
      <Table.Td className="rx-col-nowrap">
        <SinceCell person={person} now={now} />
      </Table.Td>
      <Table.Td>{person.deviceName ?? UI_MESSAGES.common.emptyValue}</Table.Td>
    </Table.Tr>
  );
});

const PresenceCard = memo(function PresenceCard({ person, zoneName, fresh, now, personaLinks }: RowProps) {
  const place = [zoneName, person.deviceName].filter(Boolean).join(' · ');
  return (
    <Paper withBorder p="sm" className={fresh ? 'rx-card-fresh' : undefined}>
      <Stack gap={4}>
        <PersonaName person={person} link={personaLinks} />
        <Text size="sm" c="dimmed">
          {person.departmentName}
        </Text>
        {place && <Text size="sm">{place}</Text>}
        <SinceCell person={person} now={now} />
      </Stack>
    </Paper>
  );
});

function PersonaName({ person, link }: { person: PresencePerson; link: boolean }) {
  if (!link) return <Text size="sm">{person.name}</Text>;
  return (
    <Anchor
      size="sm"
      renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId: person.personaId }} />}
    >
      {person.name}
    </Anchor>
  );
}

function SinceCell({ person, now }: { person: PresencePerson; now: number }) {
  return (
    <Group gap={6} wrap="wrap">
      <Text size="sm">{formatSince(person.since, now)}</Text>
      {isOverDay(person.overDay, person.since, now) && (
        <Tooltip label={T.overDayHint}>
          <Badge size="sm" color="orange">
            {T.overDay}
          </Badge>
        </Tooltip>
      )}
    </Group>
  );
}
