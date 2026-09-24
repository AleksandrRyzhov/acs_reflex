import { Alert, Button, Center, Group, Loader, Menu, Pagination, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { PERSONA_PAGE_SIZES, UI_MESSAGES, type PersonaListItem, type PersonaSort } from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { ColumnsMenu } from '../components/personas/ColumnsMenu';
import { PERSONA_COLUMNS } from '../components/personas/columns';
import { PersonaFormDrawer } from '../components/personas/PersonaFormDrawer';
import { PermissionGate } from '../components/PermissionGate';
import { usePermission } from '../hooks/usePermission';
import { useColumnVisibility } from '../hooks/useColumnVisibility';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from './root';
import { personaSearchSchema, type PersonaSearch } from './personas.search';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 50;
const DEFAULT_SORT: PersonaSort = 'fio';
const DEFAULT_ORDER: 'asc' | 'desc' = 'asc';
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Список сотрудников (шаг 60) — главный рабочий экран кадровика и охраны.
 *
 * Состояние (поиск, страница, размер страницы, сортировка) хранится
 * только в URL (`useSearch`/`navigate`), а не в useState: ссылку можно
 * переслать, «Назад» возвращает прежний поиск. См. «Примечание» в задании
 * шага — на шагах 63–64 сюда же лягут фильтры, на шаге 77 — выбор
 * «к тем, кто сейчас в списке» для массовых операций.
 */
function PersonasPage() {
  const navigate = useNavigate({ from: '/personas' });
  const search = personasRoute.useSearch();

  const page = search.page ?? DEFAULT_PAGE;
  const pageSize = search.pageSize ?? DEFAULT_PAGE_SIZE;
  const sort = search.sort ?? DEFAULT_SORT;
  const order = search.order ?? DEFAULT_ORDER;

  // Поле ввода — своё состояние с debounce; в URL уходит только отложенное
  // значение (задание шага 60, «Над таблицей»). Держим поле в синхроне
  // с URL, чтобы «Назад» браузера подставил обратно прежний текст поиска.
  const [inputValue, setInputValue] = useState(search.q ?? '');
  const [debounced] = useDebouncedValue(inputValue, SEARCH_DEBOUNCE_MS);

  useEffect(() => {
    setInputValue(search.q ?? '');
  }, [search.q]);

  useEffect(() => {
    if (debounced === (search.q ?? '')) return;
    void navigate({
      search: (prev) => ({ ...prev, q: debounced || undefined, page: undefined }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const personas = useQuery({
    queryKey: queryKeys.personas.list({ q: search.q, page, pageSize, sort, order }),
    queryFn: () => personasApi.list({ q: search.q, page, pageSize, sort, order }),
    placeholderData: keepPreviousData,
  });

  // Выбор видимых колонок (шаг 61) — личная настройка рабочего места,
  // хранится в localStorage, а не в URL и не на сервере.
  const columnVisibility = useColumnVisibility('personas', PERSONA_COLUMNS);
  const visibleColumns = PERSONA_COLUMNS.filter((column) => columnVisibility.visible.has(column.id));

  const queryClient = useQueryClient();
  const canUpdate = usePermission('personas.update');
  const canDelete = usePermission('personas.delete');

  // 'new' — форма создания; id — изменение (форма открывается после загрузки
  // PersonaDetail ниже, в строке списка нет примечания и телефона).
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PersonaListItem | null>(null);

  const editingPersona = useQuery({
    queryKey: queryKeys.personas.detail(editingId ?? ''),
    queryFn: () => personasApi.get(editingId as string),
    enabled: editingId !== null && editingId !== 'new',
  });

  const remove = useMutation({
    mutationFn: (id: string) => personasApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.personas.all });
      notify.success(UI_MESSAGES.personas.deleted);
      setDeleting(null);
    },
  });

  function updateSort(nextSort: PersonaSort) {
    void navigate({
      search: (prev) => ({
        ...prev,
        sort: nextSort,
        order: prev.sort === nextSort && prev.order === 'asc' ? 'desc' : 'asc',
        page: undefined,
      }),
    });
  }

  function updatePage(nextPage: number) {
    void navigate({ search: (prev) => ({ ...prev, page: nextPage }) });
  }

  function updatePageSize(nextPageSize: number) {
    void navigate({ search: (prev) => ({ ...prev, pageSize: nextPageSize, page: undefined }) });
  }

  const totalPages = personas.data ? Math.max(1, Math.ceil(personas.data.total / pageSize)) : 1;
  const hasSearch = (search.q ?? '') !== '';

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.personas.title}
        actions={
          <GatedButton permission="personas.create" onClick={() => setEditingId('new')}>
            {UI_MESSAGES.personas.addItem}
          </GatedButton>
        }
      />

      <Group justify="space-between" align="flex-end" wrap="wrap">
        <TextInput
          placeholder={UI_MESSAGES.personas.searchPlaceholder}
          value={inputValue}
          onChange={(event) => setInputValue(event.currentTarget.value)}
          w={320}
        />
        <Group gap="sm" wrap="nowrap">
          {personas.isSuccess && (
            <Text c="dimmed" size="sm">
              {UI_MESSAGES.personas.found(personas.data.total)}
            </Text>
          )}
          <ColumnsMenu
            visible={columnVisibility.visible}
            onToggle={columnVisibility.toggle}
            onReset={columnVisibility.reset}
          />
        </Group>
      </Group>

      {personas.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {personas.isError && (
        <Alert color="red" title={personas.error.message}>
          <Button variant="light" onClick={() => personas.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {personas.isSuccess && personas.data.items.length === 0 && (
        <Stack align="center" gap="md" py="xl">
          <Text c="dimmed">{hasSearch ? UI_MESSAGES.personas.emptySearch : UI_MESSAGES.personas.empty}</Text>
        </Stack>
      )}

      {personas.isSuccess && personas.data.items.length > 0 && (
        <>
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                {visibleColumns.map((column) => (
                  <Table.Th key={column.id}>
                    {column.sort ? (
                      <Button variant="subtle" size="compact-sm" px={0} onClick={() => updateSort(column.sort as PersonaSort)}>
                        {column.label}
                        {sort === column.sort && (order === 'asc' ? ' ↑' : ' ↓')}
                      </Button>
                    ) : (
                      column.label
                    )}
                  </Table.Th>
                ))}
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {personas.data.items.map((item) => (
                <Table.Tr key={item.id}>
                  {visibleColumns.map((column) => (
                    <Table.Td key={column.id}>{column.render(item)}</Table.Td>
                  ))}
                  <Table.Td>
                    <Menu withinPortal position="bottom-end">
                      <Menu.Target>
                        <Button variant="subtle" size="compact-sm">
                          {UI_MESSAGES.common.actions}
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item disabled={!canUpdate} onClick={() => setEditingId(item.id)}>
                          {UI_MESSAGES.personas.editItem}
                        </Menu.Item>
                        <Menu.Item disabled={!canDelete} color="red" onClick={() => setDeleting(item)}>
                          {UI_MESSAGES.personas.deleteItem}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          <Group justify="space-between">
            <Select
              data={PERSONA_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
              value={String(pageSize)}
              onChange={(value) => value && updatePageSize(Number(value))}
              w={100}
              allowDeselect={false}
            />
            <Pagination total={totalPages} value={page} onChange={updatePage} />
          </Group>
        </>
      )}

      <PersonaFormDrawer
        // key пересоздаёт форму при каждом открытии — иначе initialValues
        // useForm, захваченные один раз, не подхватят другую персону или
        // очищенные поля создания при повторном открытии Drawer.
        key={editingId ?? 'closed'}
        // «Изменить» открывает форму только после загрузки PersonaDetail —
        // до этого момента drawer не открыт, чтобы не мигнуть пустой формой
        // создания вместо изменения (в строке списка нет примечания и телефона).
        opened={editingId === 'new' || (editingId !== null && editingPersona.isSuccess)}
        persona={editingId !== null && editingId !== 'new' ? editingPersona.data : undefined}
        onClose={() => setEditingId(null)}
      />

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.personas.confirmDeleteTitle}
        message={deleting ? UI_MESSAGES.personas.confirmDeleteMessage(deleting.fio) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export const personasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas',
  validateSearch: (search): PersonaSearch => personaSearchSchema.parse(search),
  component: () => (
    <PermissionGate permission="personas.view" fallback={<NoAccess />}>
      <PersonasPage />
    </PermissionGate>
  ),
});
