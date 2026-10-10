import { Alert, Anchor, Button, Center, Loader, Table, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { journalApi, type JournalListParams } from '../../api/journal';
import { usePermission } from '../../hooks/usePermission';
import { journalEntryKey } from '../../lib/journal-feed';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { EventCell, PersonaCell, SourceCell, TimeCell } from '../journal/JournalCells';
import { IconHistory } from '../icons';

const T = UI_MESSAGES.home;
const J = UI_MESSAGES.journal;

/** Сколько проходов на главной; остальное — в журнале. */
const LATEST_LIMIT = 8;

/** Константа, а не литерал в компоненте: объект — часть ключа запроса. */
const PARAMS: JournalListParams = { sources: ['access'] };

/**
 * Последние проходы объекта (под `journal.view`) — первая страница журнала
 * с фильтром «доступ» за сутки. Живая: ключ под ['journal', 'recent'] будят
 * те же сигналы, что ленту (карта SSE).
 */
export function LatestPassagesCard() {
  const canViewPersonas = usePermission('personas.view');
  const canViewDevices = usePermission('devices.view');
  const query = useQuery({ queryKey: queryKeys.journal.recent(PARAMS), queryFn: () => journalApi.list(PARAMS) });
  const rows = query.data?.items.slice(0, LATEST_LIMIT) ?? [];

  return (
    <SectionCard
      title={T.eventsTitle}
      icon={<IconHistory size={16} />}
      aside={
        <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/journal" search={{ src: 'access' }} />}>
          {T.eventsAll}
        </Anchor>
      }
    >
      {query.isPending && (
        <Center py="md">
          <Loader size="sm" />
        </Center>
      )}

      {query.isError && (
        <Alert color="red" title={J.loadError}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed">
          {T.eventsEmpty}
        </Text>
      )}

      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={560} type="native">
          <Table verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={150}>{J.columnTime}</Table.Th>
                <Table.Th>{J.columnEvent}</Table.Th>
                <Table.Th>{J.columnPersona}</Table.Th>
                <Table.Th>{J.columnSource}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((entry) => (
                <Table.Tr key={journalEntryKey(entry)}>
                  <Table.Td>
                    <TimeCell entry={entry} />
                  </Table.Td>
                  <Table.Td>
                    <EventCell entry={entry} />
                  </Table.Td>
                  <Table.Td>
                    <PersonaCell entry={entry} link={canViewPersonas} withDepartment={false} />
                  </Table.Td>
                  <Table.Td>
                    <SourceCell entry={entry} link={canViewDevices} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </SectionCard>
  );
}
