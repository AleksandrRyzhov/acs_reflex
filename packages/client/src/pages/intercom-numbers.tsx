import { Alert, Button, Center, Group, Loader, Modal, Stack, Table, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { UI_MESSAGES, type IntercomNumberView } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { intercomNumbersApi } from '../api/intercom-numbers';
import { CenterSettingsSelect } from '../components/intercom/CenterSelects';
import { IntercomNumberForm } from '../components/intercom/IntercomNumberForm';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { NotFoundPage } from '../components/common/NotFoundPage';
import { FeatureGate } from '../components/FeatureGate';
import { PageHeader } from '../components/common/PageHeader';
import { IconAlertTriangle, IconChevronDown, IconChevronUp, IconDialpad, IconDoor, IconSearch } from '../components/icons';
import { PermissionGate } from '../components/PermissionGate';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { compareIntercomNumbers, RECIPIENT_NAME_LIMIT, summarizeOrigin } from '../lib/intercom/number-scope';
import { intercomNumbersRoute } from '../routes/intercom-numbers';

const T = UI_MESSAGES.intercom.numbers;

/** Справочник номеров домофона (шаг 212). */
function IntercomNumbersPage() {
  const search = intercomNumbersRoute.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const numbers = useQuery({ queryKey: queryKeys.intercom.numbers, queryFn: intercomNumbersApi.list });
  const settings = useQuery({ queryKey: queryKeys.intercom.settings, queryFn: intercomNumbersApi.settings });

  const [editing, setEditing] = useState<string | 'new' | null>(search.open ?? null);
  const [followedOpen, setFollowedOpen] = useState(search.open);
  if (search.open !== followedOpen) {
    setFollowedOpen(search.open);
    if (search.open) setEditing(search.open);
  }

  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [deleting, setDeleting] = useState<IntercomNumberView | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => intercomNumbersApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.intercom.numbers });
      queryClient.invalidateQueries({ queryKey: queryKeys.intercom.settings });
      queryClient.invalidateQueries({ queryKey: queryKeys.users.intercomNumbersAll });
      notify.success(T.deleted);
      setDeleting(null);
    },
  });

  function closeEditor(): void {
    setEditing(null);
    if (search.open) void navigate({ to: '/intercom/numbers', search: {}, replace: true });
  }

  function openEditor(id: string | 'new'): void {
    setEditing(id);
    if (id !== 'new') {
      void navigate({ to: '/intercom/numbers', search: { open: id }, replace: true });
    } else if (search.open) {
      void navigate({ to: '/intercom/numbers', search: {}, replace: true });
    }
  }

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('ru');
    const rows = (numbers.data ?? []).filter((item) => {
      if (!needle) return true;
      if (item.number.toLocaleLowerCase('ru').includes(needle)) return true;
      if (item.name.toLocaleLowerCase('ru').includes(needle)) return true;
      return item.recipients.some((recipient) => recipient.displayName.toLocaleLowerCase('ru').includes(needle));
    });
    const direction = order === 'asc' ? 1 : -1;
    return rows.sort((a, b) => direction * compareIntercomNumbers(a.number, b.number));
  }, [numbers.data, query, order]);

  const editingId = editing !== null && editing !== 'new' ? editing : null;
  const editingNumber = editingId ? numbers.data?.find((item) => item.id === editingId) : undefined;
  const addButton = (
    <GatedButton permission="intercom.manage" onClick={() => openEditor('new')}>
      {T.create}
    </GatedButton>
  );

  const deletingTitle = deleting ? T.numberTitle(deleting.number, deleting.name) : '';
  const centerUse = centerUsage(deleting, settings.data);
  const deleteMessage =
    deleting && (centerUse.global || centerUse.terminals > 0)
      ? T.confirmDeleteCenter({ title: deletingTitle, ...centerUse })
      : T.confirmDelete(deletingTitle);

  return (
    <Stack gap="md">
      <PageHeader title={T.title} actions={addButton} />
      <CenterSettingsSelect />

      {numbers.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {numbers.isError && (
        <Alert color="red" title={numbers.error.message}>
          <Button variant="light" onClick={() => void numbers.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {numbers.isSuccess && numbers.data.length === 0 && (
        <EmptyBlock icon={<IconDialpad size={22} />} title={T.empty} description={T.emptyHint} />
      )}

      {numbers.isSuccess && numbers.data.length > 0 && (
        <>
          <TextInput
            placeholder={T.searchPlaceholder}
            aria-label={T.search}
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          {visible.length === 0 ? (
            <EmptyBlock icon={<IconSearch size={22} />} title={T.emptySearch} />
          ) : (
            <Table.ScrollContainer minWidth={860} type="native">
              <Table striped highlightOnHover verticalSpacing="sm" className="rx-table-oneline">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>
                      <UnstyledButton
                        className="rx-sort"
                        data-active
                        onClick={() => setOrder((current) => (current === 'asc' ? 'desc' : 'asc'))}
                      >
                        {T.columnNumber}
                        {order === 'asc' ? <IconChevronUp size={14} stroke={2.25} /> : <IconChevronDown size={14} stroke={2.25} />}
                      </UnstyledButton>
                    </Table.Th>
                    <Table.Th className="rx-cell-wrap">{T.columnName}</Table.Th>
                    <Table.Th className="rx-cell-wrap">{T.columnRecipients}</Table.Th>
                    <Table.Th>{T.columnDoor}</Table.Th>
                    <Table.Th className="rx-cell-wrap">{T.columnOrigin}</Table.Th>
                    <Table.Th className="rx-row-actions" />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {visible.map((item) => (
                    <Table.Tr key={item.id}>
                      <Table.Td>
                        <NumberCell item={item} />
                      </Table.Td>
                      <Table.Td className="rx-cell-wrap">{item.name}</Table.Td>
                      <Table.Td className="rx-cell-wrap">
                        <RecipientList recipients={item.recipients} />
                      </Table.Td>
                      <Table.Td>
                        <DoorMark open={item.canOpenDoor} />
                      </Table.Td>
                      <Table.Td className="rx-cell-wrap">{originLabel(item)}</Table.Td>
                      <Table.Td className="rx-row-actions">
                        <Group gap={4} justify="flex-end" wrap="nowrap">
                          <GatedButton
                            permission="intercom.manage"
                            size="compact-sm"
                            variant="subtle"
                            onClick={() => openEditor(item.id)}
                          >
                            {UI_MESSAGES.common.edit}
                          </GatedButton>
                          <GatedButton
                            permission="intercom.manage"
                            size="compact-sm"
                            color="red"
                            variant="subtle"
                            onClick={() => setDeleting(item)}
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
        </>
      )}

      <Modal
        opened={editing !== null}
        onClose={closeEditor}
        title={editing === 'new' ? T.createTitle : T.editTitle}
        size="lg"
      >
        {editing === 'new' && <IntercomNumberForm key="new" onOpen={openEditor} onSuccess={closeEditor} />}
        {editingId && numbers.isPending && (
          <Center py="xl">
            <Loader />
          </Center>
        )}
        {editingId && numbers.isSuccess && editingNumber && (
          <IntercomNumberForm key={editingNumber.id} number={editingNumber} onOpen={openEditor} onSuccess={closeEditor} />
        )}
        {editingId && numbers.isSuccess && !editingNumber && <Text size="sm">{T.missing}</Text>}
      </Modal>

      <ConfirmModal
        opened={deleting !== null}
        title={T.confirmDeleteTitle}
        message={deleteMessage}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

function centerUsage(
  item: IntercomNumberView | null,
  settings: { centerNumberId: string | null; deviceOverrides: ReadonlyArray<{ centerNumberId: string | null }> } | undefined,
): { global: boolean; terminals: number } {
  if (!item || !settings) return { global: false, terminals: 0 };
  return {
    global: settings.centerNumberId === item.id,
    terminals: settings.deviceOverrides.filter((row) => row.centerNumberId === item.id).length,
  };
}

function originLabel(item: IntercomNumberView): string {
  const summary = summarizeOrigin({
    allTerminals: item.allTerminals,
    territoryNames: item.territories.map((zone) => zone.name),
    deviceNames: item.devices.map((device) => device.name),
  });
  if (summary.kind === 'all') return T.originAll;
  if (summary.kind === 'names') {
    return summary.names.length > 0 ? summary.names.join(', ') : UI_MESSAGES.common.emptyValue;
  }
  const text = T.originCounts(summary.terminals, summary.zones);
  return text.length > 0 ? text : UI_MESSAGES.common.emptyValue;
}

function NumberCell({ item }: { item: IntercomNumberView }) {
  const silent = item.recipients.every((recipient) => !recipient.isActive);
  return (
    <Group gap={6} wrap="nowrap">
      <Text ff="monospace" fz="lg" fw={600} lh={1.1}>
        {item.number}
      </Text>
      {silent && (
        <Tooltip label={T.nobodyAnswers}>
          <Text component="span" c="orange" lh={1} style={{ display: 'inline-flex' }}>
            <IconAlertTriangle size={16} />
          </Text>
        </Tooltip>
      )}
    </Group>
  );
}

function RecipientList({ recipients }: { recipients: IntercomNumberView['recipients'] }) {
  if (recipients.length === 0) return UI_MESSAGES.common.emptyValue;
  const shown = recipients.slice(0, RECIPIENT_NAME_LIMIT);
  const more = recipients.length - shown.length;
  return (
    <Text size="sm">
      {shown.map((recipient, index) => (
        <span key={recipient.userId}>
          {index > 0 ? ', ' : null}
          {recipient.isActive ? (
            recipient.displayName
          ) : (
            <Tooltip label={T.recipientDisabled}>
              <Text span c="dimmed">
                {recipient.displayName}
              </Text>
            </Tooltip>
          )}
        </span>
      ))}
      {more > 0 ? ` ${T.recipientsMore(more)}` : null}
    </Text>
  );
}

function DoorMark({ open }: { open: boolean }) {
  if (!open) return UI_MESSAGES.common.emptyValue;
  return (
    <Tooltip label={T.canOpenDoor}>
      <Text component="span" lh={1} style={{ display: 'inline-flex' }}>
        <IconDoor size={18} />
      </Text>
    </Tooltip>
  );
}

/** Компонент маршрута — грузится лениво. */
export function IntercomNumbersRouteComponent() {
  // Домофония выключена (ADR-0052) — адреса для оператора нет: тот же экран, что у несуществующего, без запросов.
  return (
    <FeatureGate feature="intercom" fallback={<NotFoundPage />}>
      <PermissionGate permission="intercom.manage" fallback={<NoAccess />}>
        <IntercomNumbersPage />
      </PermissionGate>
    </FeatureGate>
  );
}
