import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Pagination,
  Stack,
  Table,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import {
  PERSONA_PAGE_SIZE_MAX,
  PERSONA_PAGE_SIZE_MIN,
  UI_MESSAGES,
  encodePersonaFilter,
  personaFilterQuerySchema,
  type PersonaColumnId,
  type PersonaFilter,
  type PersonaListItem,
  type PersonaSearchField,
  type PersonaSort,
} from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { personasApi } from '../api/personas';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { ColumnsMenu } from '../components/personas/ColumnsMenu';
import { PERSONA_COLUMNS } from '../components/personas/columns';
import { PersonaFilterSummary, countActiveDimensions } from '../components/personas/PersonaFilterSummary';
import { PersonaSearchBar } from '../components/personas/PersonaSearchBar';
import { CardSearchModal } from '../components/personas/CardSearchModal';
import { IconChevronDown, IconChevronUp, IconCreditCard, IconDots, IconPencil, IconPlus, IconSearch, IconTrash, IconUsers } from '../components/icons';
import { PermissionGate } from '../components/PermissionGate';
import { usePermission } from '../hooks/usePermission';
import { useColumnVisibility } from '../hooks/useColumnVisibility';
import { useFitPageSize } from '../hooks/useFitPageSize';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { personasRoute } from '../routes/personas';
import type { PersonaSearch } from '../routes/personas.search';

const DEFAULT_PAGE = 1;
const DEFAULT_SORT: PersonaSort = 'fio';
const DEFAULT_ORDER: 'asc' | 'desc' = 'asc';
const DEFAULT_SEARCH_FIELD: PersonaSearchField = 'lastName';

/** Пауза перед сменой размера страницы, пока окно тянут мышью: один запрос в конце, а не на каждый пиксель. */
const RESIZE_DEBOUNCE_MS = 250;

/** Под таблицей: пагинация (32) + отступ Stack (16) + нижнее поле страницы (до 32 на широком экране). */
const BELOW_TABLE_RESERVE = 80;

/**
 * Список сотрудников (шаг 60) — главный рабочий экран кадровика и охраны.
 *
 * Состояние (поиск и его поле, страница, сортировка) хранится только в URL
 * (`useSearch`/`navigate`), а не в useState: ссылку можно переслать, «Назад»
 * возвращает прежний поиск. Размера страницы в URL нет: столько строк,
 * сколько помещается в окно, — список не прокручивается, листают пагинацией.
 * Массовое изменение (шаг 77) на поиск не опирается: отбор задаётся
 * условиями на своей странице /personas/bulk, сюда вынесена только кнопка перехода.
 */
function PersonasPage() {
  const navigate = useNavigate({ from: '/personas' });
  const search = personasRoute.useSearch();

  const page = search.page ?? DEFAULT_PAGE;
  const sort = search.sort ?? DEFAULT_SORT;
  const order = search.order ?? DEFAULT_ORDER;
  const searchField = search.field ?? DEFAULT_SEARCH_FIELD;

  const fit = useFitPageSize<HTMLDivElement>({
    reserve: BELOW_TABLE_RESERVE,
    min: PERSONA_PAGE_SIZE_MIN,
    max: PERSONA_PAGE_SIZE_MAX,
  });
  // leading: первый замер уходит в запрос сразу, ждём только при последующих.
  const [pageSize] = useDebouncedValue(fit.pageSize, RESIZE_DEBOUNCE_MS, { leading: true });

  function applySearch(q: string) {
    void navigate({
      search: (prev) => ({ ...prev, q: q || undefined, page: undefined }),
    });
  }

  function updateSearchField(field: PersonaSearchField, q: string) {
    void navigate({
      search: (prev) => ({
        ...prev,
        field: field === DEFAULT_SEARCH_FIELD ? undefined : field,
        q: q || undefined,
        // Поиск не менялся (пустой до и после) — страница остаётся.
        page: q || prev.q ? undefined : prev.page,
      }),
    });
  }

  // Фильтр (шаг 64) — производная от URL, а не отдельное состояние:
  // разбирается той же функцией из shared, что и на сервере.
  const filter = useMemo(
    () => parsePersonaFilter(search),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [search.dep, search.depSub, search.pos, search.grp, search.val, search.photo],
  );
  const activeDimensions = countActiveDimensions(filter);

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

  // Справочник — для имён в плашках фильтра; тот же ключ, что у формы (шаг 62).
  const reference = useQuery({
    queryKey: queryKeys.personas.reference,
    queryFn: () => personasApi.reference(),
  });

  // Поле поиска без текста ни на что не влияет — его смена при пустой
  // строке не меняет ключ и не шлёт запрос.
  const listParams = {
    q: search.q,
    field: search.q ? searchField : undefined,
    page,
    pageSize: pageSize ?? undefined,
    sort,
    order,
    filter,
  };
  const personas = useQuery({
    queryKey: queryKeys.personas.list(listParams),
    queryFn: () => personasApi.list(listParams),
    // Пока высота не измерена, размер страницы неизвестен — не грузим
    // страницу, которую тут же пришлось бы перезапросить.
    enabled: pageSize !== null,
    placeholderData: keepPreviousData,
  });

  // Фильтр — ровно одно подразделение в режиме «Только»: создание сотрудника
  // открывается с ним (шаг 64, п. 4) — кадровик заводит людей пачкой в один отдел.
  const presetDepartmentId =
    filter.departments?.mode === 'include' && filter.departments.ids.length === 1
      ? filter.departments.ids[0]
      : undefined;

  // Выбор видимых колонок (шаг 61) — личная настройка рабочего места,
  // хранится в localStorage, а не в URL и не на сервере.
  const columnVisibility = useColumnVisibility('personas', PERSONA_COLUMNS);
  // Узкий экран (аудит 2026-10): ФИО и подразделение без прокрутки вбок, второстепенные
  // кнопки шапки — в меню. Настройка колонок рабочего места от этого не меняется.
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const visibleColumns = PERSONA_COLUMNS.filter(
    (column) => columnVisibility.visible.has(column.id) && (!narrow || NARROW_COLUMNS.has(column.id)),
  );
  const canBulk = usePermission('personas.bulk');

  const queryClient = useQueryClient();
  const canUpdate = usePermission('personas.update');
  const canDelete = usePermission('personas.delete');

  const [deleting, setDeleting] = useState<PersonaListItem | null>(null);
  const [cardSearchOpened, setCardSearchOpened] = useState(false);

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

  const totalPages = personas.data ? Math.max(1, Math.ceil(personas.data.total / personas.data.pageSize)) : 1;
  const hasSearch = (search.q ?? '') !== '' || activeDimensions > 0;

  // Окно стало выше — строк на странице больше, страниц меньше: текущая
  // могла оказаться за концом списка. Переходим на последнюю, а не показываем пустоту.
  useEffect(() => {
    if (personas.data && !personas.isPlaceholderData && page > totalPages) {
      void navigate({ search: (prev) => ({ ...prev, page: totalPages === 1 ? undefined : totalPages }), replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personas.data, personas.isPlaceholderData, page, totalPages]);

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.personas.title}
        actions={
          // Одна главная кнопка — первой, остальные на виду (просьба заказчика 2026-10: не прятать);
          // корзина — последней, красноватой. На узком экране в ряд не влезают — там они в «⋯».
          // Поиск по карте и корзина (шаг 78) — под правом списка: страница уже за ним.
          <Group gap="xs" wrap="wrap" justify="flex-end">
            <GatedButton
              permission="personas.create"
              leftSection={<IconPlus size={16} />}
              onClick={() => void navigate({ to: '/personas/new', search: { departmentId: presetDepartmentId } })}
            >
              {UI_MESSAGES.personas.addItem}
            </GatedButton>
            {narrow ? (
              <Menu withinPortal position="bottom-end">
                <Menu.Target>
                  <ActionIcon variant="default" size="lg" aria-label={UI_MESSAGES.common.actions}>
                    <IconDots size={18} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    leftSection={<IconUsers size={16} />}
                    disabled={!canBulk}
                    onClick={() => void navigate({ to: '/personas/bulk' })}
                  >
                    {UI_MESSAGES.personaBulk.openButton}
                  </Menu.Item>
                  <Menu.Item leftSection={<IconCreditCard size={16} />} onClick={() => setCardSearchOpened(true)}>
                    {UI_MESSAGES.cardSearch.openButton}
                  </Menu.Item>
                  <Menu.Divider />
                  <Menu.Item leftSection={<IconTrash size={16} />} onClick={() => void navigate({ to: '/personas/deleted' })}>
                    {UI_MESSAGES.personaTrash.openButton}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            ) : (
              <>
                <GatedButton
                  permission="personas.bulk"
                  variant="default"
                  leftSection={<IconUsers size={16} />}
                  onClick={() => void navigate({ to: '/personas/bulk' })}
                >
                  {UI_MESSAGES.personaBulk.openButton}
                </GatedButton>
                <Button variant="default" leftSection={<IconCreditCard size={16} />} onClick={() => setCardSearchOpened(true)}>
                  {UI_MESSAGES.cardSearch.openButton}
                </Button>
                <Button
                  variant="light"
                  color="red"
                  leftSection={<IconTrash size={16} />}
                  onClick={() => void navigate({ to: '/personas/deleted' })}
                >
                  {UI_MESSAGES.personaTrash.openButton}
                </Button>
              </>
            )}
          </Group>
        }
      />

      <Group justify="space-between" align="flex-end" wrap="wrap">
        <PersonaSearchBar field={searchField} q={search.q} onSearch={applySearch} onFieldChange={updateSearchField} />
        <Group gap="sm" wrap="wrap">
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

      <PersonaFilterSummary filter={filter} reference={reference.data} onChange={updateFilter} />

      {/* Контейнер измеряется useFitPageSize: от его верха до низа окна — место под строки. */}
      <div ref={fit.containerRef}>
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
          <Table.ScrollContainer minWidth={narrow ? 0 : 960} type="native">
            {/* rx-table-oneline: строка в одну линию — иначе высота строки «плавает» и подбор числа строк промахивается. */}
            <Table striped highlightOnHover verticalSpacing="sm" className={narrow ? 'rx-table-oneline rx-table-narrow' : 'rx-table-oneline'}>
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
                  <Table.Th className="rx-row-actions" />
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
                      className="rx-row-actions"
                      onClick={(event) => {
                        // Кнопки действий не открывают карточку.
                        event.stopPropagation();
                      }}
                    >
                      {/* Действия прямо в строке; на узком экране — иконками, чтобы влезли рядом с ФИО. */}
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        {narrow ? (
                          <>
                            <ActionIcon
                              variant="default"
                              disabled={!canUpdate}
                              aria-label={UI_MESSAGES.personas.editItem}
                              onClick={() => void navigate({ to: '/personas/$personaId', params: { personaId: item.id } })}
                            >
                              <IconPencil size={16} />
                            </ActionIcon>
                            <ActionIcon
                              variant="light"
                              color="red"
                              disabled={!canDelete}
                              aria-label={UI_MESSAGES.personas.deleteItem}
                              onClick={() => setDeleting(item)}
                            >
                              <IconTrash size={16} />
                            </ActionIcon>
                          </>
                        ) : (
                          <>
                            <GatedButton
                              permission="personas.update"
                              size="compact-sm"
                              variant="default"
                              leftSection={<IconPencil size={14} />}
                              onClick={() => void navigate({ to: '/personas/$personaId', params: { personaId: item.id } })}
                            >
                              {UI_MESSAGES.personas.editItem}
                            </GatedButton>
                            <GatedButton
                              permission="personas.delete"
                              size="compact-sm"
                              color="red"
                              variant="light"
                              leftSection={<IconTrash size={14} />}
                              onClick={() => setDeleting(item)}
                            >
                              {UI_MESSAGES.personas.deleteItem}
                            </GatedButton>
                          </>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </div>

      {personas.isSuccess && personas.data.items.length > 0 && (
        <Group justify="center">
          <Pagination total={totalPages} value={page} onChange={updatePage} />
        </Group>
      )}

      <CardSearchModal opened={cardSearchOpened} onClose={() => setCardSearchOpened(false)} />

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

/** Колонки узкого экрана: кто и откуда — остальное в карточке сотрудника. */
const NARROW_COLUMNS: ReadonlySet<PersonaColumnId> = new Set<PersonaColumnId>(['fio', 'department']);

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

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function PersonasRouteComponent() {
  return (
    <PermissionGate permission="personas.view" fallback={<NoAccess />}>
      <PersonasPage />
    </PermissionGate>
  );
}
