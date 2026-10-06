import { Alert, Anchor, Button, Center, Group, Loader, Modal, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { devicesApi } from '../api/devices';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DeviceConnectionForm } from '../components/devices/DeviceConnectionForm';
import { DeviceForm } from '../components/devices/DeviceForm';
import { DeviceStatusBadge } from '../components/devices/DeviceStatusBadge';
import { formatAddress } from '../components/devices/format-address';
import { DeviceProbePanel } from '../components/devices/DeviceProbePanel';
import { useDeviceProbe } from '../components/devices/useDeviceProbe';
import { PermissionGate } from '../components/PermissionGate';
import { isConfirmableError, useConfirmation } from '../lib/confirmable';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconFaceId } from '../components/icons';
import { rootRoute } from './root';

/**
 * Список устройств. Начинался как справочник (шаг 45); с этапа 2 здесь
 * подключение, проверка связи (шаг 92) и живой статус (шаг 96), поэтому
 * эталон экрана справочника — должности (_PATTERNS.md).
 */
function DevicesPage() {
  const queryClient = useQueryClient();

  const devices = useQuery({
    queryKey: queryKeys.devices.all,
    queryFn: () => devicesApi.list(),
  });

  // Состояние связи живёт в памяти сервера и обновляется по транзитному
  // device.statusChanged (шаг 95) — отдельным запросом, одним на весь список.
  const statuses = useQuery({
    queryKey: queryKeys.devices.statuses,
    queryFn: () => devicesApi.statuses(),
    select: (items) => new Map(items.map((status) => [status.deviceId, status])),
  });

  const [editing, setEditing] = useState<DeviceItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<DeviceItem | null>(null);
  const [connecting, setConnecting] = useState<DeviceItem | null>(null);
  const [probing, setProbing] = useState<DeviceItem | null>(null);
  const probe = useDeviceProbe();

  // Проверка запускается действием оператора (кнопкой или сохранением
  // подключения), а не эффектом при открытии окна: каждая попытка с неверным
  // паролем приближает блокировку адреса сервера на терминале.
  const startProbe = (device: DeviceItem) => {
    setProbing(device);
    probe.reset();
    probe.mutate({ deviceId: device.id });
  };

  // device.notCleared (шаг 116) — сервер отвечает «можно, но уточните»: на
  // терминале остаются записанные системой люди (см. lib/confirmable.ts).
  const notCleared = useConfirmation<RemoveRequest>();
  // device.inUse — устройство попало в группу после того, как список загрузился:
  // диалог удаления не предупредил о группах, спрашиваем с их названиями.
  const inUse = useConfirmation<RemoveRequest>();

  const remove = useMutation({
    mutationFn: ({ id, ...options }: RemoveRequest) => devicesApi.remove(id, options),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(UI_MESSAGES.devices.deleted);
      setDeleting(null);
      notCleared.clear();
      inUse.clear();
    },
    onError: (error, request) => {
      setDeleting(null);
      inUse.clear();
      notCleared.clear();
      if (isConfirmableError(error, 'device.inUse')) {
        inUse.ask(error, request);
        return;
      }
      if (isConfirmableError(error, 'device.notCleared')) {
        notCleared.ask(error, request);
        return;
      }
      // Свой onError отключает общий показ ошибок в mutationCache — показываем сами.
      notify.error(error);
    },
  });

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.devices.title}
        actions={
          <GatedButton permission="devices.manage" onClick={() => setEditing('new')}>
            {UI_MESSAGES.devices.create}
          </GatedButton>
        }
      />

      {devices.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {devices.isError && (
        <Alert color="red" title={devices.error.message}>
          <Button variant="light" onClick={() => devices.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {devices.isSuccess && devices.data.length === 0 && (
        <EmptyBlock
          icon={<IconFaceId size={22} />}
          title={UI_MESSAGES.devices.empty}
          action={
            <GatedButton permission="devices.manage" onClick={() => setEditing('new')}>
              {UI_MESSAGES.devices.create}
            </GatedButton>
          }
        />
      )}

      {devices.isSuccess && devices.data.length > 0 && (
        <Table.ScrollContainer minWidth={900} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{UI_MESSAGES.devices.columnName}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.columnStatus}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.columnConnection}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.columnAccessGroupCount}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.columnUpdatedAt}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {devices.data.map((device) => (
                <Table.Tr key={device.id}>
                  <Table.Td>
                    <Anchor
                      // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
                      renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: device.id }} />}
                    >
                      {device.name}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    {/* Пока статусы грузятся или не загрузились — пусто: состояние не угадываем. */}
                    {statuses.data?.get(device.id) && <DeviceStatusBadge status={statuses.data.get(device.id)!} />}
                  </Table.Td>
                  {/* Значок «настроено» шага 92 заменён столбцом статуса: «не настроено» — одно из его состояний. */}
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>
                    <Text size="sm" c="dimmed">
                      {device.host === null ? '—' : formatAddress(device)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{device.accessGroupCount}</Table.Td>
                  <Table.Td>{formatDateTime(device.updatedAt)}</Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap" w="100%">
                      <GatedButton
                        permission="devices.manage"
                        size="compact-sm"
                        variant="subtle"
                        onClick={() => setEditing(device)}
                      >
                        {UI_MESSAGES.common.edit}
                      </GatedButton>
                      <GatedButton
                        permission="devices.manage"
                        size="compact-sm"
                        variant="subtle"
                        onClick={() => setConnecting(device)}
                      >
                        {UI_MESSAGES.devices.connect}
                      </GatedButton>
                      <GatedButton
                        permission="devices.manage"
                        size="compact-sm"
                        variant="subtle"
                        disabled={!device.configured}
                        onClick={() => startProbe(device)}
                      >
                        {UI_MESSAGES.devices.probe}
                      </GatedButton>
                      <GatedButton
                        permission="devices.manage"
                        size="compact-sm"
                        color="red"
                        variant="subtle"
                        onClick={() => setDeleting(device)}
                      >
                        {UI_MESSAGES.common.delete}
                      </GatedButton>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? UI_MESSAGES.devices.createTitle : UI_MESSAGES.devices.editTitle}
      >
        {editing === 'new' && <DeviceForm onSuccess={() => setEditing(null)} />}
        {editing !== null && editing !== 'new' && (
          <DeviceForm device={editing} onSuccess={() => setEditing(null)} />
        )}
      </Modal>

      <Modal
        opened={connecting !== null}
        onClose={() => setConnecting(null)}
        title={connecting ? UI_MESSAGES.devices.connectionTitle(connecting.name) : ''}
      >
        {connecting && (
          <DeviceConnectionForm
            device={connecting}
            onSaved={(saved) => {
              setConnecting(null);
              // Сразу проверяем: так новый пароль и адрес проверяются при вводе (ADR-0012).
              startProbe(saved);
            }}
          />
        )}
      </Modal>

      <Modal
        opened={probing !== null}
        onClose={() => setProbing(null)}
        title={probing ? UI_MESSAGES.devices.probeTitle(probing.name) : ''}
        size="lg"
      >
        {probing && <DeviceProbePanel deviceId={probing.id} probe={probe} />}
      </Modal>

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.devices.confirmDeleteTitle}
        message={
          deleting === null
            ? ''
            : deleting.accessGroupCount > 0
              ? UI_MESSAGES.devices.confirmDeleteInGroupsMessage(deleting.name, deleting.accessGroupCount)
              : UI_MESSAGES.devices.confirmDeleteMessage(deleting.name)
        }
        confirmLabel={
          deleting && deleting.accessGroupCount > 0 ? UI_MESSAGES.devices.deleteFromAccessGroups : UI_MESSAGES.common.delete
        }
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() =>
          deleting && remove.mutate({ id: deleting.id, detachAccessGroups: deleting.accessGroupCount > 0 })
        }
        onClose={() => setDeleting(null)}
      />

      <ConfirmModal
        opened={inUse.pending !== null}
        title={UI_MESSAGES.devices.confirmDeleteTitle}
        message={inUse.pending?.error.message ?? ''}
        confirmLabel={UI_MESSAGES.devices.deleteFromAccessGroups}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => inUse.pending && remove.mutate({ ...inUse.pending.values, detachAccessGroups: true })}
        onClose={() => inUse.clear()}
      >
        <Text size="sm">{UI_MESSAGES.devices.inUseQuestion}</Text>
      </ConfirmModal>

      <ConfirmModal
        opened={notCleared.pending !== null}
        title={UI_MESSAGES.devices.notClearedTitle}
        message={notCleared.pending?.error.message ?? ''}
        confirmLabel={UI_MESSAGES.devices.deleteNotCleared}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => notCleared.pending && remove.mutate({ ...notCleared.pending.values, notCleared: true })}
        onClose={() => notCleared.clear()}
      >
        <Text size="sm">{UI_MESSAGES.devices.notClearedQuestion}</Text>
      </ConfirmModal>
    </Stack>
  );
}

type RemoveRequest = { id: string; notCleared?: boolean; detachAccessGroups?: boolean };

export const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/devices',
  component: () => (
    <PermissionGate permission="devices.view" fallback={<NoAccess />}>
      <DevicesPage />
    </PermissionGate>
  ),
});
