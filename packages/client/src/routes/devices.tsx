import { Alert, Badge, Button, Center, Group, Loader, Modal, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type DeviceItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { devicesApi } from '../api/devices';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DeviceConnectionForm } from '../components/devices/DeviceConnectionForm';
import { DeviceForm } from '../components/devices/DeviceForm';
import { DeviceProbePanel } from '../components/devices/DeviceProbePanel';
import { useDeviceProbe } from '../components/devices/useDeviceProbe';
import { PermissionGate } from '../components/PermissionGate';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from './root';

/**
 * Справочник устройств (шаг 45) — эталон для должностей, подразделений,
 * расписаний и групп доступа: структура страницы, форма и удаление
 * копируются с этого экрана без новых решений (см. _PATTERNS.md,
 * «Экран справочника»).
 */
function DevicesPage() {
  const queryClient = useQueryClient();

  const devices = useQuery({
    queryKey: queryKeys.devices.all,
    queryFn: () => devicesApi.list(),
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

  const remove = useMutation({
    mutationFn: (id: string) => devicesApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(UI_MESSAGES.devices.deleted);
      setDeleting(null);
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
        <Stack align="center" gap="md" py="xl">
          <Text c="dimmed">{UI_MESSAGES.devices.empty}</Text>
          <GatedButton permission="devices.manage" onClick={() => setEditing('new')}>
            {UI_MESSAGES.devices.create}
          </GatedButton>
        </Stack>
      )}

      {devices.isSuccess && devices.data.length > 0 && (
        <Table striped highlightOnHover verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{UI_MESSAGES.devices.columnName}</Table.Th>
              <Table.Th>{UI_MESSAGES.devices.columnConnection}</Table.Th>
              <Table.Th>{UI_MESSAGES.devices.columnAccessGroupCount}</Table.Th>
              <Table.Th>{UI_MESSAGES.devices.columnUpdatedAt}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {devices.data.map((device) => (
              <Table.Tr key={device.id}>
                <Table.Td>{device.name}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Badge variant="light" color={device.configured ? 'green' : 'gray'}>
                      {device.configured ? UI_MESSAGES.devices.configured : UI_MESSAGES.devices.notConfigured}
                    </Badge>
                    {device.host !== null && (
                      <Text size="sm" c="dimmed">
                        {formatAddress(device)}
                      </Text>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>{device.accessGroupCount}</Table.Td>
                <Table.Td>{formatDateTime(device.updatedAt)}</Table.Td>
                <Table.Td>
                  <Group gap="xs" justify="flex-start" wrap="nowrap" w="100%">
                    <GatedButton
                      permission="devices.manage"
                      size="xs"
                      variant="light"
                      onClick={() => setEditing(device)}
                    >
                      {UI_MESSAGES.common.edit}
                    </GatedButton>
                    <GatedButton
                      permission="devices.manage"
                      size="xs"
                      variant="light"
                      onClick={() => setConnecting(device)}
                    >
                      {UI_MESSAGES.devices.connect}
                    </GatedButton>
                    <GatedButton
                      permission="devices.manage"
                      size="xs"
                      variant="light"
                      disabled={!device.configured}
                      onClick={() => startProbe(device)}
                    >
                      {UI_MESSAGES.devices.probe}
                    </GatedButton>
                    <GatedButton
                      permission="devices.manage"
                      size="xs"
                      color="red"
                      variant="light"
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
        message={deleting ? UI_MESSAGES.devices.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

/** `host` или `host:порт`; IPv6 в квадратных скобках, чтобы порт не слился с адресом. */
function formatAddress(device: DeviceItem): string {
  const host = device.host?.includes(':') ? `[${device.host}]` : (device.host ?? '');
  return device.port === null ? host : `${host}:${device.port}`;
}

export const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/devices',
  component: () => (
    <PermissionGate permission="devices.view" fallback={<NoAccess />}>
      <DevicesPage />
    </PermissionGate>
  ),
});
