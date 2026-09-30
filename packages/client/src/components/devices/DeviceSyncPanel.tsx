import { Alert, Anchor, Group, Loader, Paper, Progress, SimpleGrid, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import {
  UI_MESSAGES,
  type DeviceItem,
  type DeviceStatus,
  type DeviceSyncFailure,
  type DeviceSyncOverview,
  type DeviceSyncQueue,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { devicesApi } from '../../api/devices';
import { usePermission } from '../../hooks/usePermission';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';

const T = UI_MESSAGES.devices;

/** Фазы раунда в порядке, в котором их проходит исполнитель (ADR-0019), и «ждут» — в конце. */
const PHASES: ReadonlyArray<keyof DeviceSyncQueue> = [
  'deletes',
  'templates',
  'changes',
  'additions',
  'cards',
  'faces',
  'retire',
  'waiting',
];

/**
 * Синхронизация принятого устройства (шаг 118): идущий раунд, глубокая
 * сверка, что ещё ждёт записи — по фазам раунда, отказы терминала со
 * ссылками на сотрудников; кнопки «синхронизировать», «глубокая сверка»,
 * «перезалить всё».
 *
 * Статус живёт в памяти сервера и в сверке, считаемой при запросе; экран
 * перечитывает его по транзитному device.syncProgress (не чаще раза в
 * секунду на устройство) — invalidation-map.ts.
 */
export function DeviceSyncPanel({ device, status }: { device: DeviceItem; status: DeviceStatus | null }) {
  const queryClient = useQueryClient();
  const [confirmingResync, setConfirmingResync] = useState(false);
  const online = status?.state === 'online';

  const sync = useQuery({
    queryKey: queryKeys.devices.sync(device.id),
    queryFn: () => devicesApi.sync(device.id),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.devices.sync(device.id) });

  const syncNow = useMutation({
    mutationFn: () => devicesApi.syncNow(device.id),
    onSuccess: () => {
      refresh();
      notify.success(T.syncRequested);
    },
  });

  const deepReconcile = useMutation({
    mutationFn: () => devicesApi.deepReconcile(device.id),
    onSuccess: () => {
      refresh();
      notify.success(T.deepReconcileRequested);
    },
  });

  const fullResync = useMutation({
    mutationFn: () => devicesApi.fullResync(device.id),
    onSuccess: () => {
      refresh();
      notify.success(T.fullResyncRequested);
      setConfirmingResync(false);
    },
  });

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start">
          <Title order={4}>{T.syncTitle}</Title>
          <Group gap="xs">
            <Tooltip label={T.syncNowHint} multiline w={320}>
              <span>
                <GatedButton
                  permission="devices.manage"
                  variant="light"
                  disabled={!online}
                  loading={syncNow.isPending}
                  onClick={() => syncNow.mutate()}
                >
                  {T.syncNow}
                </GatedButton>
              </span>
            </Tooltip>
            <Tooltip label={T.deepReconcileHint} multiline w={320}>
              <span>
                <GatedButton
                  permission="devices.manage"
                  variant="light"
                  disabled={!online || sync.data?.deep != null}
                  loading={deepReconcile.isPending}
                  onClick={() => deepReconcile.mutate()}
                >
                  {T.deepReconcile}
                </GatedButton>
              </span>
            </Tooltip>
            {/* Разрешено и без связи: это пометка в базе, раунды придут с подключением. */}
            <GatedButton permission="devices.manage" variant="light" color="red" onClick={() => setConfirmingResync(true)}>
              {T.fullResync}
            </GatedButton>
          </Group>
        </Group>

        {!online && (
          <Text size="sm" c="dimmed">
            {T.syncNeedsOnline}
          </Text>
        )}

        {sync.isPending && <Loader size="sm" />}
        {sync.isError && <Alert color="red">{sync.error.message}</Alert>}
        {sync.isSuccess && <SyncDetails overview={sync.data} />}
      </Stack>

      <ConfirmModal
        opened={confirmingResync}
        title={T.confirmFullResyncTitle}
        message={T.confirmFullResyncMessage(device.name)}
        confirmLabel={T.fullResync}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={fullResync.isPending}
        onConfirm={() => fullResync.mutate()}
        onClose={() => setConfirmingResync(false)}
      />
    </Paper>
  );
}

function SyncDetails({ overview }: { overview: DeviceSyncOverview }) {
  const round = overview.running
    ? overview.progress
      ? T.syncRoundRunning(overview.progress.done, overview.progress.total)
      : T.syncRoundPreparing
    : T.syncRoundIdle;

  return (
    <Stack gap="sm">
      {/* Ошибки уровня устройства — готовым текстом с сервера. */}
      {overview.errors.map((error, index) => (
        <Alert key={`${error.code}-${index}`} color="red">
          {error.message}
        </Alert>
      ))}

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Stack gap="xs">
          <Rows
            rows={[
              [T.syncRound, round],
              [T.syncLastRound, overview.lastRoundAt === null ? T.notTracked : formatDateTime(overview.lastRoundAt)],
              [T.syncDeep, overview.deep === null ? T.syncDeepIdle : T.syncDeepStates[overview.deep]],
            ]}
          />
          {overview.progress && overview.progress.total > 0 && (
            <Progress value={(overview.progress.done / overview.progress.total) * 100} animated />
          )}
        </Stack>
        <SyncQueue queue={overview.queue} />
      </SimpleGrid>

      {overview.failuresTotal > 0 && <SyncFailures failures={overview.failures} total={overview.failuresTotal} />}
    </Stack>
  );
}

function SyncQueue({ queue }: { queue: DeviceSyncQueue | null }) {
  if (queue === null) {
    return (
      <Text size="sm" c="dimmed">
        {T.syncQueueUnavailable}
      </Text>
    );
  }
  const pending = PHASES.filter((phase) => (queue[phase] ?? 0) > 0);
  if (pending.length === 0) {
    return (
      <Text size="sm" c="teal">
        {T.syncConverged}
      </Text>
    );
  }
  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {T.syncQueueTitle}
      </Text>
      <Rows rows={pending.map((phase) => [T.syncPhases[phase], String(queue[phase])])} />
      {queue.faces === null && (
        <Text size="xs" c="dimmed">
          {T.syncFacesUnsupported}
        </Text>
      )}
    </Stack>
  );
}

function SyncFailures({ failures, total }: { failures: DeviceSyncFailure[]; total: number }) {
  const canOpenPersonas = usePermission('personas.view');
  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {T.syncFailuresTitle}
      </Text>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{T.syncFailureEmployee}</Table.Th>
            <Table.Th>{T.syncFailureReason}</Table.Th>
            <Table.Th>{T.syncFailureRetry}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {failures.map((failure) => (
            <Table.Tr key={failure.personaId}>
              <Table.Td>
                <PersonaName failure={failure} link={canOpenPersonas && !failure.deleted} />
              </Table.Td>
              <Table.Td style={{ overflowWrap: 'anywhere' }}>{failure.error.message}</Table.Td>
              <Table.Td>
                {failure.errorClass === 'conflict' && failure.retryAt !== null
                  ? T.syncRetryAt(formatDateTime(failure.retryAt))
                  : T.syncRetryOnChange}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {total > failures.length && (
        <Text size="xs" c="dimmed">
          {T.syncFailuresShown(failures.length, total)}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Ссылка на карточку — только тому, кто может её открыть (страница устройства
 * открыта под devices.view, карточка — под personas.view); удалённого — без
 * ссылки: его карточка отвечает 404, он в корзине.
 */
function PersonaName({ failure, link }: { failure: DeviceSyncFailure; link: boolean }): ReactNode {
  const name = failure.deleted ? T.syncPersonaDeleted(failure.fio) : failure.fio;
  if (!link) return name;
  return (
    <Anchor renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId: failure.personaId }} />}>
      {name}
    </Anchor>
  );
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <Table withRowBorders={false} verticalSpacing={4}>
      <Table.Tbody>
        {rows.map(([label, value]) => (
          <Table.Tr key={label}>
            <Table.Td c="dimmed" w="60%">
              {label}
            </Table.Td>
            <Table.Td>{value}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
