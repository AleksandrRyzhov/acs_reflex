import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Pagination,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  PERSONA_PAGE_SIZES,
  UI_MESSAGES,
  encodePersonaFilter,
  personaFilterQuerySchema,
  type PersonaFilter,
  type PersonaListItem,
  type PersonaSort,
} from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { ColumnsMenu } from '../components/personas/ColumnsMenu';
import { PERSONA_COLUMNS } from '../components/personas/columns';
import {
  PersonaFilterPanel,
  PersonaFilterSummary,
  countActiveDimensions,
} from '../components/personas/PersonaFilterPanel';
import { PersonaFormDrawer } from '../components/personas/PersonaFormDrawer';
import { IconChevronDown, IconChevronUp, IconDots, IconSearch, IconUsers } from '../components/icons';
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
 * шага — на шагах 63–64 сюда же легли фильтры. Массовое изменение (шаг 77)
 * на фильтр и поиск не опирается: отбор задаётся условиями на своей
 * странице /personas/bulk, сюда вынесена только кнопка перехода.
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

  // Фильтр (шаг 64) — производная от URL, а не отдельное состояние:
  // разбирается той же функцией из shared, что и на сервере.
  const filter = useMemo(
    () => parsePersonaFilter(search),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [search.dep, search.depSub, search.pos, search.grp, search.val, search.photo],
  );
  const activeDimensions = countActiveDimensions(filter);
  const [filtersExpanded, setFiltersExpanded] = useState(false);

  function updateFilter(next: PersonaFilter) {
    const params = encodePersonaFilter(next);
    void navigate({
      search: (prev) => ({
        ...prev,
        dep: params.dep,
        depSub: params.depSub === '1' ? 1 : undefined,
        pos: params.pos,
        grp: params.grp,
        val: params.val,
        photo: params.photo,
        page: undefined,
      }),
    });
  }

  // Справочник — для опций панели и имён в плашках; тот же ключ, что у формы (шаг 62).
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  const personas = useQuery({
    queryKey: queryKeys.personas.list({ q: search.q, page, pageSize, sort, order, filter }),
    queryFn: () => personasApi.list({ q: search.q, page, pageSize, sort, order, filter }),
    placeholderData: keepPreviousData,
  });

  // Фильтр — ровно одно подразделение в режиме «Только»: форма создания
  // открывается с ним (шаг 64, п. 4) — кадровик заводит людей пачкой в один отдел.
  const presetDepartmentId =
    filter.departments?.mode === 'include' && filter.departments.ids.length === 1
      ? filter.departments.ids[0]
      : undefined;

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
  const hasSearch = (search.q ?? '') !== '' || activeDimensions > 0;

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.personas.title}
        actions={
          <Group gap="sm">
            {/* Корзина (шаг 78) — под тем же правом, что и сам список: страница уже за ним. */}
            <Button variant="default" onClick={() => void navigate({ to: '/personas/deleted' })}>
              {UI_MESSAGES.personaTrash.openButton}
            </Button>
            <GatedButton permission="personas.bulk" variant="default" onClick={() => void navigate({ to: '/personas/bulk' })}>
              {UI_MESSAGES.personaBulk.openButton}
            </GatedButton>
            <GatedButton permission="personas.create" onClick={() => setEditingId('new')}>
              {UI_MESSAGES.personas.addItem}
            </GatedButton>
          </Group>
        }
      />

      <Group justify="space-between" align="flex-end" wrap="wrap">
        <TextInput
          placeholder={UI_MESSAGES.personas.searchPlaceholder}
          value={inputValue}
          onChange={(event) => setInputValue(event.currentTarget.value)}
          leftSection={<IconSearch size={16} />}
          w={{ base: '100%', sm: 320 }}
        />
        <Group gap="sm" wrap="wrap">
          <Button
            variant={activeDimensions > 0 ? 'light' : 'default'}
            onClick={() => setFiltersExpanded((value) => !value)}
          >
            {UI_MESSAGES.personaFilters.toggle(activeDimensions)}
          </Button>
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

      <PersonaFilterPanel
        expanded={filtersExpanded}
        filter={filter}
        reference={reference.data}
        onChange={updateFilter}
      />
      <PersonaFilterSummary filter={filter} reference={reference.data} onChange={updateFilter} />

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
        <EmptyBlock
          icon={hasSearch ? <IconSearch size={22} /> : <IconUsers size={22} />}
          title={hasSearch ? UI_MESSAGES.personas.emptySearch : UI_MESSAGES.personas.empty}
        />
      )}

      {personas.isSuccess && personas.data.items.length > 0 && (
        <>
          <Table.ScrollContainer minWidth={960} type="native">
            <Table striped highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  {visibleColumns.map((column) => (
                    <Table.Th key={column.id}>
                      {column.sort ? (
                        <UnstyledButton
                          className="rx-sort"
                          data-active={sort === column.sort || undefined}
                          onClick={() => updateSort(column.sort as PersonaSort)}
                        >
                          {column.label}
                          {sort === column.sort &&
                            (order === 'asc' ? <IconChevronUp size={14} stroke={2.25} /> : <IconChevronDown size={14} stroke={2.25} />)}
                        </UnstyledButton>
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
                  <Table.Tr
                    key={item.id}
                    // Вся строка ведёт в карточку (шаг 69); ФИО — ещё и ссылка
                    // для открытия в новой вкладке (см. колонку fio).
                    style={{ cursor: 'pointer' }}
                    onClick={() => void navigate({ to: '/personas/$personaId', params: { personaId: item.id } })}
                  >
                    {visibleColumns.map((column) => (
                      <Table.Td key={column.id}>{column.render(item)}</Table.Td>
                    ))}
                    <Table.Td
                      onClick={(event) => {
                        // Меню действий не открывает карточку. Клики из его портала всплывают
                        // по дереву React сюда же — и здесь же останавливаются.
                        event.stopPropagation();
                      }}
                    >
                      <Menu withinPortal position="bottom-end">
                        <Menu.Target>
                          <ActionIcon aria-label={UI_MESSAGES.common.actions}>
                            <IconDots size={18} />
                          </ActionIcon>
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
          </Table.ScrollContainer>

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
        initialDepartmentId={presetDepartmentId}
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

/**
 * Сырые параметры URL → PersonaFilter через personaFilterQuerySchema из
 * shared. Испорченная ссылка (`dep=xx:1`) даёт пустой фильтр целиком,
 * а не частично применённый: показывать «половину» фильтра, о которой
 * оператор не просил, хуже, чем показать всех.
 */
function parsePersonaFilter(search: PersonaSearch): PersonaFilter {
  const parsed = personaFilterQuerySchema.safeParse({
    dep: search.dep,
    depSub: search.depSub === 1 ? '1' : undefined,
    pos: search.pos,
    grp: search.grp,
    val: search.val,
    photo: search.photo,
  });
  return parsed.success ? parsed.data : {};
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
