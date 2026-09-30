import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  MultiSelect,
  Stack,
  Table,
  TextInput,
} from '@mantine/core';
import {
  EVENT_CATALOG,
  EVENT_GROUPS,
  UI_MESSAGES,
  journalEventTypes,
  type EventType,
  type JournalEntry,
} from '@reflex/shared';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { journalApi } from '../api/journal';
import { PermissionGate } from '../components/PermissionGate';
import { usePermissions } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconHistory } from '../components/icons';
import { PageHeader } from '../components/common/PageHeader';
import { rootRoute } from './root';

/**
 * Журнал событий (шаг 43): фильтры, бесконечная прокрутка по
 * keyset-курсору и отдельная кнопка для новых событий, пришедших по SSE.
 *
 * Список типов для фильтра — только видимые оператору (шаг 34) и без
 * транзитных (шаг 95) — `journalEventTypes`: показывать в фильтре тип,
 * для которого сервер всё равно вернёт пусто, значило бы дать оператору
 * молчаливый тупик.
 */
function JournalPage() {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const visibleTypes = useMemo(() => journalEventTypes(permissions), [permissions]);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [types, setTypes] = useState<string[]>([]);
  const [search, setSearch] = useState('');

  const queryKey = [...queryKeys.journal.firstPage, { from, to, types, search }] as const;

  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      journalApi.list({
        from: from ? new Date(from).toISOString() : undefined,
        to: to ? new Date(to).toISOString() : undefined,
        types: types.length > 0 ? (types as EventType[]) : undefined,
        search: search || undefined,
        cursor: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.nextCursor ? `${lastPage.nextCursor.occurredAt}|${lastPage.nextCursor.id}` : undefined,
  });

  // Кнопка «показать новые» — не автоподстановка: SseProvider помечает
  // queryKeys.journal.firstPage устаревшим на каждое видимое событие
  // (refetchType: 'none'), а этот компонент замечает пометку сам и лишь
  // считает такие моменты, не трогая уже отрисованный список.
  const [newEventsCount, setNewEventsCount] = useState(0);
  const currentQueryKey = JSON.stringify(queryKey);

  useEffect(() => {
    setNewEventsCount(0);
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'invalidate') return;
      if (JSON.stringify(event.query.queryKey) !== currentQueryKey) return;
      setNewEventsCount((count) => count + 1);
    });
  }, [currentQueryKey, queryClient]);

  const showNewEvents = () => {
    setNewEventsCount(0);
    void queryClient.refetchQueries({ queryKey, exact: false });
  };

  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Stack gap="md">
      <PageHeader title={UI_MESSAGES.journal.title} />

      <Card padding="md">
        <Group align="flex-end" gap="sm">
          <TextInput
            label={UI_MESSAGES.journal.filterFrom}
            type="datetime-local"
            value={from}
            onChange={(event) => setFrom(event.currentTarget.value)}
          />
          <TextInput
            label={UI_MESSAGES.journal.filterTo}
            type="datetime-local"
            value={to}
            onChange={(event) => setTo(event.currentTarget.value)}
          />
          <MultiSelect
            label={UI_MESSAGES.journal.filterTypes}
            placeholder={UI_MESSAGES.journal.filterTypesPlaceholder}
            data={groupedTypeOptions(visibleTypes)}
            value={types}
            onChange={setTypes}
            searchable
            clearable
            w={280}
          />
          <TextInput
            label={UI_MESSAGES.journal.filterSearch}
            placeholder={UI_MESSAGES.journal.filterSearchPlaceholder}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            w={240}
          />
        </Group>
      </Card>

      {newEventsCount > 0 && (
        <Button variant="light" onClick={showNewEvents}>
          {UI_MESSAGES.journal.newEventsAvailable(newEventsCount)}
        </Button>
      )}

      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={860} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{UI_MESSAGES.journal.columnTime}</Table.Th>
                <Table.Th>{UI_MESSAGES.journal.columnType}</Table.Th>
                <Table.Th>{UI_MESSAGES.journal.columnActor}</Table.Th>
                <Table.Th>{UI_MESSAGES.journal.columnPersona}</Table.Th>
                <Table.Th>{UI_MESSAGES.journal.columnSummary}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((entry) => (
                <JournalRow key={entry.id} entry={entry} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      {rows.length === 0 && !query.isPending && (
        <EmptyBlock icon={<IconHistory size={22} />} title={UI_MESSAGES.journal.empty} />
      )}

      {query.hasNextPage && (
        <Button
          variant="default"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {UI_MESSAGES.journal.loadMore}
        </Button>
      )}
    </Stack>
  );
}

function JournalRow({ entry }: { entry: JournalEntry }) {
  return (
    <Table.Tr>
      <Table.Td>{formatDateTime(entry.occurredAt)}</Table.Td>
      <Table.Td>
        <Badge variant="light">{entry.title}</Badge>
      </Table.Td>
      <Table.Td>{entry.actorLoginSnapshot ?? entry.actorNameSnapshot ?? UI_MESSAGES.journal.systemActor}</Table.Td>
      <Table.Td>
        <PersonaCell entry={entry} />
      </Table.Td>
      <Table.Td>{entry.summary}</Table.Td>
    </Table.Tr>
  );
}

/**
 * Сотрудник события (шаг 70): снапшот имени ссылкой на карточку. Ссылки —
 * только для сотрудников: у остальных сущностей своих страниц нет. Мягко
 * удалённый сотрудник сохраняет personaId, и ссылка ведёт на «не найден
 * или удалён» — это ожидаемо, снапшот при этом остаётся читаемым.
 */
function PersonaCell({ entry }: { entry: JournalEntry }) {
  if (entry.personaNameSnapshot === null) return null;
  if (entry.personaId === null) return entry.personaNameSnapshot;

  const personaId = entry.personaId;
  return (
    <Anchor
      // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
      renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}
    >
      {entry.personaNameSnapshot}
    </Anchor>
  );
}

/** Опции MultiSelect, сгруппированные так же, как каталог типов (EVENT_GROUPS). */
function groupedTypeOptions(types: readonly EventType[]): { group: string; items: { value: string; label: string }[] }[] {
  const byGroup = new Map<string, { value: string; label: string }[]>();

  for (const type of types) {
    const definition = EVENT_CATALOG[type];
    const groupTitle = EVENT_GROUPS[definition.group];
    const items = byGroup.get(groupTitle) ?? [];
    items.push({ value: type, label: definition.title });
    byGroup.set(groupTitle, items);
  }

  return [...byGroup.entries()].map(([group, items]) => ({ group, items }));
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU');
}

export const journalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/journal',
  component: () => (
    <PermissionGate permission="journal.view">
      <JournalPage />
    </PermissionGate>
  ),
});
