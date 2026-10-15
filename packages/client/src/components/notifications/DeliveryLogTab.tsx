import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  ERROR_CATALOG,
  formatErrorMessage,
  UI_MESSAGES,
  type DeliveryOutcome,
  type DeliveryRecord,
  type DeliveryStats,
  type ErrorCode,
} from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { formatEventTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { EmptyBlock } from '../common/EmptyBlock';
import { IconSearch, IconSend } from '../icons';

const T = UI_MESSAGES.notifications.log;

/** Журнал в памяти сервера: SSE на каждое сообщение не нужен — опрос, пока вкладка открыта. */
const LOG_REFETCH_MS = 5_000;

const OUTCOME_COLOR: Record<DeliveryOutcome, string> = {
  sent: 'green',
  retrying: 'orange',
  dropped: 'gray',
  failed: 'red',
};

/** Вкладка «Журнал отправки» раздела «Рассылки» (шаг 167): последние 500 сообщений. */
export function DeliveryLogTab() {
  const log = useQuery({
    queryKey: queryKeys.notifications.log,
    queryFn: notificationsApi.log,
    refetchInterval: LOG_REFETCH_MS,
  });
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [search, setSearch] = useState('');

  const records = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('ru-RU');
    return (log.data?.records ?? []).filter(
      (record) =>
        (!onlyErrors || record.outcome !== 'sent') &&
        (needle === '' || record.recipientName.toLocaleLowerCase('ru-RU').includes(needle)),
    );
  }, [log.data, onlyErrors, search]);

  if (log.isPending) {
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );
  }

  if (log.isError) {
    return (
      <Alert color="red" title={log.error.message}>
        <Button variant="default" size="xs" onClick={() => void log.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  return (
    <Stack gap="md">
      <StatsCards stats={log.data.stats} />

      <Card padding="md">
        <Group gap="md" align="center" wrap="wrap">
          <TextInput
            aria-label={T.search}
            placeholder={T.search}
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            style={{ flex: 1, minWidth: 200 }}
          />
          <Switch
            label={T.onlyErrors}
            checked={onlyErrors}
            onChange={(event) => setOnlyErrors(event.currentTarget.checked)}
          />
        </Group>
      </Card>

      {log.data.records.length === 0 ? (
        <EmptyBlock icon={<IconSend size={22} />} title={T.empty} description={T.emptyHint} />
      ) : records.length === 0 ? (
        <EmptyBlock icon={<IconSearch size={22} />} title={T.notFound} />
      ) : (
        <Table.ScrollContainer minWidth={1000} type="native">
          <Table striped highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnTime}</Table.Th>
                <Table.Th>{T.columnRecipient}</Table.Th>
                <Table.Th>{T.columnSource}</Table.Th>
                <Table.Th>{T.columnWhat}</Table.Th>
                <Table.Th>{T.columnOutcome}</Table.Th>
                <Table.Th>{T.columnReason}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {records.map((record, index) => (
                <LogRow key={`${record.at}-${index}`} record={record} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

/** Плашки счётчиков по всем каналам с запуска сервера. */
function StatsCards({ stats }: { stats: DeliveryStats }) {
  const sum = (key: 'sent' | 'failed' | 'dropped') => stats.channels.reduce((total, channel) => total + channel[key], 0);
  const cards = [
    { label: T.statSent, value: sum('sent') },
    { label: T.statQueued, value: stats.queued },
    { label: T.statFailed, value: sum('failed'), tone: 'red' },
    { label: T.statDropped, value: sum('dropped') },
  ];
  return (
    <Stack gap={6}>
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        {cards.map((card) => (
          <Paper key={card.label} withBorder p="md">
            <Text size="sm" c="dimmed">
              {card.label}
            </Text>
            <Text fz={28} fw={700} lh={1.2} c={card.tone && card.value > 0 ? card.tone : undefined}>
              {card.value}
            </Text>
          </Paper>
        ))}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {T.statsHint}
      </Text>
    </Stack>
  );
}

function LogRow({ record }: { record: DeliveryRecord }) {
  const reason = reasonText(record.errorCode);
  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
          {formatEventTime(record.at)}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm">{record.recipientName}</Text>
      </Table.Td>
      <Table.Td>
        <SourceCell source={record.source} />
      </Table.Td>
      <Table.Td maw={320}>
        <Tooltip label={record.title} multiline maw={360} openDelay={300}>
          <Text size="sm" lineClamp={1}>
            {record.title}
          </Text>
        </Tooltip>
      </Table.Td>
      <Table.Td>
        <Badge color={OUTCOME_COLOR[record.outcome]} miw="max-content">
          {T.outcomes[record.outcome]}
        </Badge>
      </Table.Td>
      <Table.Td>
        <Text size="sm" c={reason ? undefined : 'dimmed'}>
          {reason ?? UI_MESSAGES.common.emptyValue}
        </Text>
      </Table.Td>
    </Table.Tr>
  );
}

/** Источник: правило и рассылка — ссылкой, открывающей их шторку; тест правила — на правило. */
function SourceCell({ source }: { source: DeliveryRecord['source'] }) {
  const label = source.kind === 'rule' ? T.ruleSource(source.label) : source.label;
  const tab = source.kind === 'delivery' ? 'deliveries' : source.kind === 'rule' || source.kind === 'test' ? 'rules' : null;
  if (!source.id || !tab) return <Text size="sm">{label}</Text>;
  return (
    <Anchor
      size="sm"
      renderRoot={(props) => <Link {...props} to="/notifications" search={{ tab, open: source.id ?? undefined }} />}
    >
      {label}
    </Anchor>
  );
}

/** Код записи словами: свои причины очереди и ответы Telegram, иначе — шаблон из каталога ошибок. */
function reasonText(code: string | null): string | null {
  if (code === null) return null;
  const known = T.reasons[code];
  if (known) return known;
  if (code in ERROR_CATALOG) return formatErrorMessage(code as ErrorCode);
  return T.unknownReason(code);
}
