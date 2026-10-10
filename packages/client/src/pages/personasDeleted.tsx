import { Alert, Anchor, Button, Center, Drawer, Group, Loader, Pagination, Select, Stack, Table, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  PERSONA_PAGE_SIZES,
  UI_MESSAGES,
  type DeletedPersonaItem,
  type PersonaRestoreResult,
  type RestorePersonaDto,
} from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createRoute, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { BackToList } from '../components/personas/BackToList';
import { PersonaHistoryFeed } from '../components/personas/history/PersonaHistoryFeed';
import { PermissionGate } from '../components/PermissionGate';
import { isConfirmableError, useConfirmation } from '../lib/confirmable';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconUsers } from '../components/icons';
import { rootRoute } from '../routes/root';

const T = UI_MESSAGES.personaTrash;
const DEFAULT_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

interface RestoreRequest {
  id: string;
  dto: RestorePersonaDto;
}

/**
 * Удалённые сотрудники (шаг 78): кто, когда и кем удалён, история каждого,
 * восстановление.
 *
 * Поиск и страница — в useState, а не в URL, как у списка: ссылками на
 * корзину не обмениваются, а «Назад» из карточки восстановленного ведёт
 * сюда уже без него.
 */
function PersonasDeletedPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [inputValue, setInputValue] = useState('');
  const [debounced] = useDebouncedValue(inputValue, SEARCH_DEBOUNCE_MS);
  const q = debounced.trim() || undefined;

  // Страница запоминается вместе с поиском, для которого выбрана: новый
  // поиск начинается с первой страницы без эффекта-сброса.
  const [paging, setPaging] = useState<{ q: string | undefined; page: number }>({ q: undefined, page: 1 });
  const page = paging.q === q ? paging.page : 1;
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const deleted = useQuery({
    queryKey: queryKeys.personas.deleted({ q, page, pageSize }),
    queryFn: () => personasApi.listDeleted({ q, page, pageSize }),
    placeholderData: keepPreviousData,
  });

  const [restoring, setRestoring] = useState<DeletedPersonaItem | null>(null);
  const [historyOf, setHistoryOf] = useState<DeletedPersonaItem | null>(null);
  // persona.fioExists — сервер отвечает «можно, но уточните» (см. lib/confirmable.ts).
  const duplicate = useConfirmation<RestoreRequest>();

  const restore = useMutation({
    mutationFn: ({ id, dto }: RestoreRequest) => personasApi.restore(id, dto),
    onSuccess: (result: PersonaRestoreResult) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(T.restored);
      const cleared = result.clearedPersonnelNumber;
      if (cleared !== null) notify.info(T.personnelNumberCleared(cleared.number, cleared.ownerFio));
      setRestoring(null);
      duplicate.clear();
      // Следующее, что сделает оператор, — выдаст карту: сразу в карточку.
      void navigate({ to: '/personas/$personaId', params: { personaId: result.persona.id } });
    },
    onError: (error, request) => {
      setRestoring(null);
      if (isConfirmableError(error, 'persona.fioExists')) {
        duplicate.ask(error, request);
        return;
      }
      duplicate.clear();
      // Свой onError отключает общий показ ошибок в mutationCache — показываем сами.
      notify.error(error);
    },
  });

  const duplicatePersonaId = duplicate.pending?.error.params?.personaId;
  const totalPages = deleted.data ? Math.max(1, Math.ceil(deleted.data.total / pageSize)) : 1;

  return (
    <Stack gap="md">
      <BackToList />
      <PageHeader title={T.title} />

      <TextInput
        placeholder={T.searchPlaceholder}
        value={inputValue}
        onChange={(event) => setInputValue(event.currentTarget.value)}
        w={320}
      />

      {deleted.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {deleted.isError && (
        <Alert color="red" title={deleted.error.message}>
          <Button variant="light" onClick={() => deleted.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {deleted.isSuccess && deleted.data.items.length === 0 && (
        <EmptyBlock icon={<IconUsers size={22} />} title={q ? T.emptySearch : T.empty} />
      )}

      {deleted.isSuccess && deleted.data.items.length > 0 && (
        <>
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnFio}</Table.Th>
                <Table.Th>{T.columnPersonnelNumber}</Table.Th>
                <Table.Th>{T.columnDepartment}</Table.Th>
                <Table.Th>{T.columnDeletedAt}</Table.Th>
                <Table.Th>{T.columnDeletedBy}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {deleted.data.items.map((item) => (
                <Table.Tr key={item.id}>
                  <Table.Td>{item.fio}</Table.Td>
                  <Table.Td>{item.personnelNumber ?? UI_MESSAGES.common.emptyValue}</Table.Td>
                  <Table.Td>{item.department.name}</Table.Td>
                  <Table.Td>{formatDateTime(item.deletedAt)}</Table.Td>
                  <Table.Td>{item.deletedBy ?? UI_MESSAGES.common.emptyValue}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end" wrap="nowrap">
                      <GatedButton
                        permission="personas.history"
                        variant="subtle"
                        size="compact-sm"
                        onClick={() => setHistoryOf(item)}
                      >
                        {T.history}
                      </GatedButton>
                      <GatedButton
                        permission="personas.delete"
                        variant="light"
                        size="compact-sm"
                        onClick={() => setRestoring(item)}
                      >
                        {T.restore}
                      </GatedButton>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          <Group justify="space-between">
            <Select
              data={PERSONA_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
              value={String(pageSize)}
              onChange={(value) => {
                if (!value) return;
                setPageSize(Number(value));
                setPaging({ q, page: 1 });
              }}
              w={100}
              allowDeselect={false}
            />
            <Pagination total={totalPages} value={page} onChange={(next) => setPaging({ q, page: next })} />
          </Group>
        </>
      )}

      <Drawer
        opened={historyOf !== null}
        onClose={() => setHistoryOf(null)}
        position="right"
        size="lg"
        title={historyOf ? T.historyTitle(historyOf.fio) : ''}
      >
        {historyOf && <PersonaHistoryFeed personaId={historyOf.id} />}
      </Drawer>

      <ConfirmModal
        opened={restoring !== null}
        title={T.confirmTitle}
        message={T.confirmMessage}
        confirmLabel={T.confirmButton}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={restore.isPending}
        onConfirm={() => restoring && restore.mutate({ id: restoring.id, dto: {} })}
        onClose={() => setRestoring(null)}
      />

      <ConfirmModal
        opened={duplicate.pending !== null}
        title={UI_MESSAGES.personaForm.duplicateTitle}
        message={duplicate.pending?.error.message ?? ''}
        confirmLabel={T.duplicateConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={restore.isPending}
        onConfirm={() =>
          duplicate.pending &&
          restore.mutate({ id: duplicate.pending.values.id, dto: { confirmDuplicateFio: true } })
        }
        onClose={duplicate.clear}
      >
        {typeof duplicatePersonaId === 'string' && (
          <Anchor
            // Новая вкладка: переход в этой закрыл бы диалог подтверждения.
            // Link с target="_blank" не перехватывает клик — браузер открывает href сам.
            renderRoot={(props) => (
              <Link
                {...props}
                to="/personas/$personaId"
                params={{ personaId: duplicatePersonaId }}
                target="_blank"
                rel="noopener"
              />
            )}
          >
            {UI_MESSAGES.personaForm.duplicateOpen}
          </Anchor>
        )}
      </ConfirmModal>
    </Stack>
  );
}

export const personasDeletedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/deleted',
  component: () => (
    <PermissionGate permission="personas.view" fallback={<NoAccess />}>
      <PersonasDeletedPage />
    </PermissionGate>
  ),
});
