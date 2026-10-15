import { ActionIcon, Alert, Badge, Button, Center, Group, Loader, Menu, Stack, Switch, Table, Text, Tooltip } from '@mantine/core';
import { REPORT_MESSAGES, UI_MESSAGES, type ReportDeliveryItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { useNow } from '../../hooks/useNow';
import { usePermission } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconDots, IconPencil, IconReport, IconTrash } from '../icons';
import { ReportDeliveryDrawer, type DeliveryDrawerTarget } from './ReportDeliveryDrawer';
import { useOpenFromSearch } from './use-open-from-search';

const T = UI_MESSAGES.notifications.deliveries;

/** Вкладка «Отчёты по расписанию» раздела «Рассылки» (шаг 167). */
export function DeliveriesTab() {
  const queryClient = useQueryClient();
  const deliveries = useQuery({ queryKey: queryKeys.notifications.deliveries, queryFn: notificationsApi.deliveries });
  // «Завтра в 09:30» меняется с полуночью — минутной точности хватает.
  const now = useNow(60_000);

  const [drawer, setDrawer] = useState<DeliveryDrawerTarget | null>(null);
  const [deleting, setDeleting] = useState<ReportDeliveryItem | null>(null);
  useOpenFromSearch(
    deliveries.data,
    useCallback((delivery: ReportDeliveryItem) => setDrawer({ mode: 'edit', delivery }), []),
  );

  const remove = useMutation({
    mutationFn: (id: string) => notificationsApi.removeDelivery(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.deliveries });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(T.deleted);
      setDeleting(null);
    },
  });

  const createButton = (
    <GatedButton permission="notifications.manage" onClick={() => setDrawer({ mode: 'create' })}>
      {T.create}
    </GatedButton>
  );

  return (
    <Stack gap="md">
      <Group justify="flex-end">{createButton}</Group>

      {deliveries.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {deliveries.isError && (
        <Alert color="red" title={deliveries.error.message}>
          <Button variant="default" size="xs" onClick={() => void deliveries.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {deliveries.isSuccess && deliveries.data.length === 0 && (
        <EmptyBlock icon={<IconReport size={22} />} title={T.empty} description={T.emptyHint} action={createButton} />
      )}

      {deliveries.isSuccess && deliveries.data.length > 0 && (
        <Table.ScrollContainer minWidth={1100} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnName}</Table.Th>
                <Table.Th>{T.columnReport}</Table.Th>
                <Table.Th>{T.columnWhen}</Table.Th>
                <Table.Th>{T.columnWho}</Table.Th>
                <Table.Th>{T.columnNext}</Table.Th>
                <Table.Th>{T.columnLast}</Table.Th>
                <Table.Th>{T.columnEnabled}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {deliveries.data.map((delivery) => (
                <DeliveryRow
                  key={delivery.id}
                  delivery={delivery}
                  now={now}
                  onEdit={() => setDrawer({ mode: 'edit', delivery })}
                  onDelete={() => setDeleting(delivery)}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <ReportDeliveryDrawer target={drawer} onClose={() => setDrawer(null)} />
      <ConfirmModal
        opened={deleting !== null}
        title={T.confirmDeleteTitle}
        message={deleting ? T.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

interface DeliveryRowProps {
  delivery: ReportDeliveryItem;
  now: number;
  onEdit: () => void;
  onDelete: () => void;
}

function DeliveryRow({ delivery, now, onEdit, onDelete }: DeliveryRowProps) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');
  const R = UI_MESSAGES.notifications.rules;

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => notificationsApi.setDeliveryEnabled(delivery.id, enabled),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.notifications.deliveries });
      notify.success(T.toggled(saved.enabled));
    },
  });

  const run = useMutation({
    mutationFn: () => notificationsApi.runDelivery(delivery.id),
    onSuccess: () => notify.success(T.runQueued),
  });

  const shownRecipients = delivery.recipients.slice(0, 2);

  return (
    <Table.Tr>
      <Table.Td>
        <Tooltip label={T.ownerHint(delivery.owner.name)}>
          <Text size="sm" fw={500} c={delivery.enabled ? undefined : 'dimmed'} w="fit-content">
            {delivery.name}
          </Text>
        </Tooltip>
      </Table.Td>
      <Table.Td>
        <Stack gap={0}>
          <Text size="sm">{delivery.preset.name}</Text>
          <Text size="xs" c="dimmed">
            {REPORT_MESSAGES.types[delivery.preset.reportType].title}
          </Text>
        </Stack>
      </Table.Td>
      <Table.Td>
        <Text size="sm">{T.deliveryWhen(delivery)}</Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" component="div">
          {shownRecipients.map((recipient, index) => (
            <span key={recipient.id}>
              {index > 0 && ', '}
              {recipient.status === 'active' ? (
                recipient.name
              ) : (
                <Tooltip label={R.recipientStatus(recipient.status)}>
                  <Text span size="sm" c="dimmed">
                    {recipient.name}
                  </Text>
                </Tooltip>
              )}
            </span>
          ))}
          {delivery.recipients.length > shownRecipients.length && (
            <Tooltip
              label={delivery.recipients
                .slice(2)
                .map((recipient) => recipient.name)
                .join(', ')}
            >
              <Text span size="sm" c="dimmed">
                {' '}
                {R.more(delivery.recipients.length - shownRecipients.length)}
              </Text>
            </Tooltip>
          )}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" c={delivery.nextRunAt ? undefined : 'dimmed'}>
          {delivery.nextRunAt ? T.nextRunLabel(new Date(delivery.nextRunAt), new Date(now)) : T.nextOff}
        </Text>
      </Table.Td>
      <Table.Td>
        <LastRunCell lastRun={delivery.lastRun} now={now} />
      </Table.Td>
      <Table.Td>
        <Switch
          checked={delivery.enabled}
          disabled={!canManage || toggle.isPending}
          aria-label={T.enabledLabel(delivery.name)}
          onChange={(event) => toggle.mutate(event.currentTarget.checked)}
        />
      </Table.Td>
      <Table.Td>
        <Group gap={4} justify="flex-end" wrap="nowrap">
          <GatedButton
            permission="notifications.manage"
            size="compact-sm"
            variant="subtle"
            loading={run.isPending}
            onClick={() => run.mutate()}
          >
            {T.runNow}
          </GatedButton>
          {/* Мало места рядом с итогом запуска — «Изменить» и «Удалить» в меню (DESIGN, «Таблица — это карточка»). */}
          <Menu withinPortal position="bottom-end">
            <Menu.Target>
              <ActionIcon aria-label={UI_MESSAGES.common.actions}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconPencil size={16} />} onClick={onEdit}>
                {T.edit}
              </Menu.Item>
              <Menu.Item disabled={!canManage} color="red" leftSection={<IconTrash size={16} />} onClick={onDelete}>
                {T.delete}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/** Время планового запуска и бейдж итога; у ошибки — причина в подсказке. */
function LastRunCell({ lastRun, now }: { lastRun: ReportDeliveryItem['lastRun']; now: number }) {
  if (!lastRun) {
    return (
      <Text size="sm" c="dimmed">
        {T.lastNever}
      </Text>
    );
  }
  const badge =
    lastRun.status === 'ok' ? (
      <Badge color="green" miw="max-content">
        {T.lastOk}
      </Badge>
    ) : lastRun.status === 'skipped' ? (
      <Badge color="gray" miw="max-content">
        {T.lastSkipped}
      </Badge>
    ) : (
      <Tooltip label={lastRun.errorMessage ?? lastRun.errorCode ?? T.lastFailed} multiline maw={320}>
        <Badge color="red" miw="max-content">
          {T.lastFailed}
        </Badge>
      </Tooltip>
    );
  return (
    <Stack gap={4} align="flex-start">
      <Text size="sm">{T.nextRunLabel(new Date(lastRun.at), new Date(now))}</Text>
      {badge}
    </Stack>
  );
}
