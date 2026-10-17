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
  Select,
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
  type DeliveryChannel,
  type DeliveryOutcome,
  type DeliveryRecord,
  type DeliveryStats,
  type ErrorCode,
} from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { formatEventTime, formatShortTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { EmptyBlock } from '../common/EmptyBlock';
import { PermissionGate } from '../PermissionGate';
import { IconSearch, IconSend } from '../icons';
import { ChannelIcon } from './ChannelIcon';
import { useDeliveryChannels, useRetryChannel } from './delivery-channels';

const T = UI_MESSAGES.notifications.log;

/** Журнал в памяти сервера: SSE на каждое сообщение не нужен — опрос, пока вкладка открыта. */
const LOG_REFETCH_MS = 5_000;

const OUTCOME_COLOR: Record<DeliveryOutcome, string> = {
  sent: 'green',
  retrying: 'orange',
  dropped: 'gray',
  failed: 'red',
};

type ChannelFilter = DeliveryChannel | 'all';

/** Вкладка «Журнал отправки» раздела «Рассылки» (шаги 167, 171): последние 500 сообщений, оба канала. */
export function DeliveryLogTab() {
  const log = useQuery({
    queryKey: queryKeys.notifications.log,
    queryFn: notificationsApi.log,
    refetchInterval: LOG_REFETCH_MS,
  });
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [search, setSearch] = useState('');
  const [channel, setChannel] = useState<ChannelFilter>('all');

  const records = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('ru-RU');
    return (log.data?.records ?? []).filter(
      (record) =>
        (!onlyErrors || record.outcome !== 'sent') &&
        (channel === 'all' || record.channel === channel) &&
        (needle === '' || record.recipientName.toLocaleLowerCase('ru-RU').includes(needle)),
    );
  }, [log.data, onlyErrors, search, channel]);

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
      <PausedChannels />
      <StatsCards stats={log.data.stats} channel={channel} />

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
          <Select
            aria-label={T.channelFilter}
            value={channel}
            onChange={(value) => setChannel((value as ChannelFilter | null) ?? 'all')}
            data={[
              { value: 'all', label: T.channelAll },
              { value: 'telegram', label: UI_MESSAGES.notifications.recipients.channelTelegram },
              { value: 'email', label: UI_MESSAGES.notifications.recipients.channelEmail },
            ]}
            allowDeselect={false}
            w={180}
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
                <Table.Th>{T.columnChannel}</Table.Th>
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

/**
 * Каналы без связи над плашками (шаг 191): «Telegram: нет связи с 14:02, ждут 37» и
 * «Отправить сейчас». Канал на связи строки не получает.
 */
function PausedChannels() {
  const channels = useDeliveryChannels();
  const retry = useRetryChannel();
  const paused = (channels.data ?? []).filter((item) => item.state === 'paused');
  if (paused.length === 0) return null;
  return (
    <Stack gap="xs">
      {paused.map((item) => (
        <Paper key={item.channel} withBorder px="md" py="xs">
          <Group justify="space-between" gap="xs">
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
              <ChannelIcon channel={item.channel} />
              <Text size="sm" fw={500} c="red">
                {UI_MESSAGES.notifications.delivery.logPaused(
                  CHANNEL_LABEL[item.channel],
                  item.since ? formatShortTime(item.since) : null,
                  item.queued,
                )}
              </Text>
            </Group>
            <PermissionGate permission="notifications.manage">
              <Button
                variant="subtle"
                size="compact-sm"
                loading={retry.isPending && retry.variables === item.channel}
                onClick={() => retry.mutate(item.channel)}
              >
                {UI_MESSAGES.notifications.delivery.retryNow}
              </Button>
            </PermissionGate>
          </Group>
        </Paper>
      ))}
    </Stack>
  );
}

const CHANNEL_LABEL: Record<DeliveryChannel, string> = {
  telegram: UI_MESSAGES.notifications.recipients.channelTelegram,
  email: UI_MESSAGES.notifications.recipients.channelEmail,
};

type StatKey = 'sent' | 'queued' | 'failed' | 'dropped';

/**
 * Плашки счётчиков с запуска сервера (шаг 171 — по каналам): выбран канал —
 * его числа; «все каналы» — сумма и разбивка «Telegram N · почта M».
 */
function StatsCards({ stats, channel }: { stats: DeliveryStats; channel: ChannelFilter }) {
  const of = (key: StatKey, only: DeliveryChannel) => stats.channels.find((item) => item.channel === only)?.[key] ?? 0;
  const value = (key: StatKey) =>
    channel !== 'all'
      ? of(key, channel)
      : key === 'queued'
        ? stats.queued
        : stats.channels.reduce((total, item) => total + item[key], 0);
  const breakdown = (key: StatKey) => (channel === 'all' ? T.channelBreakdown(of(key, 'telegram'), of(key, 'email')) : null);
  const cards = [
    { key: 'sent', label: T.statSent },
    { key: 'queued', label: T.statQueued },
    { key: 'failed', label: T.statFailed, tone: 'red' },
    { key: 'dropped', label: T.statDropped },
  ].map((card) => ({ ...card, value: value(card.key as StatKey), breakdown: breakdown(card.key as StatKey) }));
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
            {card.breakdown && (
              <Text size="xs" c="dimmed">
                {card.breakdown}
              </Text>
            )}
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
  const reason = reasonText(record.errorCode, record.channel);
  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
          {formatEventTime(record.at)}
        </Text>
      </Table.Td>
      <Table.Td>
        {record.channel ? <ChannelIcon channel={record.channel} /> : <Text size="sm">{UI_MESSAGES.common.emptyValue}</Text>}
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

/**
 * Код записи словами: свои причины очереди, ответы канала (у Telegram и почты
 * одни коды значат разное), иначе — шаблон из каталога ошибок.
 */
function reasonText(code: string | null, channel: DeliveryChannel | null): string | null {
  if (code === null) return null;
  const known = T.reasons[code] ?? T.channelReasons[channel ?? 'telegram'][code];
  if (known) return known;
  if (code in ERROR_CATALOG) return formatErrorMessage(code as ErrorCode);
  return T.unknownReason(code, channel);
}
