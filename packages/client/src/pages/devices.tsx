import { Alert, Anchor, Badge, Button, Center, Group, Loader, Modal, Stack, Table, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type DeviceItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { devicesApi } from '../api/devices';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { DeviceCopyButton } from '../components/devices/DeviceCopyForm';
import { DeviceForm } from '../components/devices/DeviceForm';
import { catalogModelLabelOf } from '../components/devices/DeviceModelSelect';
import { DeviceStatusBadge } from '../components/devices/DeviceStatusBadge';
import { formatAddress } from '../components/devices/format-address';
import { PermissionGate } from '../components/PermissionGate';
import { isConfirmableError, useConfirmation } from '../lib/confirmable';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconFaceId } from '../components/icons';

/**
 * Список устройств. Начинался как справочник (шаг 45); с этапа 2 здесь
 * подключение (шаг 92) и живой статус (шаг 96), поэтому эталон экрана
 * справочника — должности (docs/PATTERNS.md). Название и подключение — одна форма.
 */
function DevicesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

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

  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<DeviceItem | null>(null);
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
          <GatedButton permission="devices.manage" onClick={() => setCreating(true)}>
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
            <GatedButton permission="devices.manage" onClick={() => setCreating(true)}>
              {UI_MESSAGES.devices.create}
            </GatedButton>
          }
        />
      )}

      {devices.isSuccess && devices.data.length > 0 && (
        <Table.ScrollContainer minWidth={1000} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{UI_MESSAGES.devices.columnName}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.catalog.columnModel}</Table.Th>
                <Table.Th>{UI_MESSAGES.devices.columnZone}</Table.Th>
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
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>
                    <DeviceCatalogModel catalogModel={device.catalogModel} />
                  </Table.Td>
                  <Table.Td>
                    <DeviceZone device={device} />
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
                      {/* Изменение — на странице устройства: там все его настройки одним блоком. */}
                      <GatedButton
                        permission="devices.manage"
                        size="compact-sm"
                        variant="subtle"
                        onClick={() => void navigate({ to: '/devices/$deviceId', params: { deviceId: device.id } })}
                      >
                        {UI_MESSAGES.common.edit}
                      </GatedButton>
                      <DeviceCopyButton source={device} size="compact-sm" variant="subtle">
                        {UI_MESSAGES.devices.copy}
                      </DeviceCopyButton>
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

      <Modal opened={creating} onClose={() => setCreating(false)} title={UI_MESSAGES.devices.createTitle}>
        {creating && (
          <DeviceForm
            onCreated={(created) => {
              setCreating(false);
              // Параметры терминала — на странице устройства: там они читаются с него.
              void navigate({ to: '/devices/$deviceId', params: { deviceId: created.id } });
            }}
          />
        )}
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

/** Модель из справочника (шаг 231); ключа нет в справочнике этого выпуска — серым. */
function DeviceCatalogModel({ catalogModel }: { catalogModel: string }) {
  const label = catalogModelLabelOf(catalogModel);
  return (
    <Text size="sm" c={label === null ? 'dimmed' : undefined}>
      {label ?? UI_MESSAGES.devices.catalog.unknownModel}
    </Text>
  );
}

/**
 * Зона двери (шаг 133). Неразмещённая принятая дверь — оранжевый бейдж «Без зоны»:
 * с доступом по зонам (шаг 137) она никого не пускает. Новая — «—»: её ещё
 * настраивают. Скрытая зона — приглушённо, с подсказкой.
 */
function DeviceZone({ device }: { device: DeviceItem }) {
  const zone = device.placement?.territory;
  if (!zone && device.adoptionState === 'adopted') {
    return <Badge color="orange">{UI_MESSAGES.territories.noZone}</Badge>;
  }
  if (!zone) return <Text size="sm">—</Text>;
  if (!zone.deleted) return <Text size="sm">{zone.name}</Text>;
  return (
    <Tooltip label={UI_MESSAGES.devices.zoneHiddenHint}>
      <Text size="sm" c="dimmed" span>
        {zone.name}
      </Text>
    </Tooltip>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function DevicesRouteComponent() {
  return (
    <PermissionGate permission="devices.view" fallback={<NoAccess />}>
      <DevicesPage />
    </PermissionGate>
  );
}
