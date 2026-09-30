import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Modal,
  MultiSelect,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ACCESS_EVENT_CATEGORIES,
  UI_MESSAGES,
  entityIdSchema,
  buildDepartmentTree,
  flattenDepartmentTree,
  type AccessEventCategory,
  type AccessEventEntry,
  type AccessEventSeverity,
  type AccessEventsPage,
  type DeviceDirection,
} from '@reflex/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { accessEventsApi, type AccessEventsListParams } from '../api/access-events';
import { departmentsApi } from '../api/departments';
import { devicesApi } from '../api/devices';
import { personasApi } from '../api/personas';
import { PermissionGate } from '../components/PermissionGate';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { usePermission } from '../hooks/usePermission';
import { formatDateTime } from '../lib/format';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconDoor } from '../components/icons';
import { rootRoute } from './root';

const MESSAGES = UI_MESSAGES.accessEvents;

/** `undefined` — цвет текста по умолчанию: обычный проход не выделяется. */
const SEVERITY_COLORS: Record<AccessEventSeverity, string | undefined> = {
  info: undefined,
  warning: 'orange.8',
  alarm: 'red.8',
};

const CATEGORY_OPTIONS = (Object.entries(ACCESS_EVENT_CATEGORIES) as [AccessEventCategory, string][]).map(
  ([value, label]) => ({ value, label }),
);

type DirectionFilter = DeviceDirection | 'all';

interface Option {
  value: string;
  label: string;
}

/** Ключ строки — первичный ключ `access_events` (шаг 98). */
function rowKey(entry: AccessEventEntry): string {
  return `${entry.deviceId}:${entry.serialNo}:${entry.occurredAt}`;
}

/**
 * Параметры URL журнала (шаг 105) — только начальный фильтр, с которым журнал
 * открывают из карточки сотрудника или устройства («Все проходы»). Дальше
 * фильтры живут в состоянии страницы, как у журнала действий: URL за ними не
 * следит. Испорченный параметр откатывается к «нет фильтра», а не ломает экран.
 */
const accessEventsSearchSchema = z.object({
  persona: entityIdSchema.optional().catch(undefined),
  device: entityIdSchema.optional().catch(undefined),
});

type AccessEventsSearch = z.infer<typeof accessEventsSearchSchema>;

/**
 * Журнал проходов (шаг 104) — по образцу журнала действий (`journal.tsx`):
 * фильтры, подгрузка страниц по keyset-курсору и кнопка «Новых событий: N».
 */
function AccessEventsPage({ preset }: { preset: AccessEventsSearch }) {
  const queryClient = useQueryClient();
  const canViewPersonas = usePermission('personas.view');
  const canViewDevices = usePermission('devices.view');

  // Начальный фильтр из ссылки — только тот, который оператор видит и может
  // снять: без права фильтр скрыт (DeviceFilter, PersonaFilter) и молча
  // сужал бы выдачу.
  const presetPersona = canViewPersonas ? preset.persona : undefined;
  const presetDevice = canViewDevices ? preset.device : undefined;
  // Подпись выбранного сотрудника — ФИО из карточки (ссылка ведёт оттуда,
  // ответ обычно уже в кэше); пока не пришёл — идентификатор.
  const presetPersonaDetail = useQuery({
    queryKey: queryKeys.personas.detail(presetPersona ?? ''),
    queryFn: () => personasApi.get(presetPersona!),
    enabled: presetPersona !== undefined,
  });

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [devices, setDevices] = useState<string[]>(presetDevice ? [presetDevice] : []);
  const [selectedPersonas, setPersonas] = useState<Option[]>(presetPersona ? [{ value: presetPersona, label: '' }] : []);
  const presetPersonaName = presetPersonaDetail.data?.fio;
  const personas = useMemo(
    () => selectedPersonas.map((option) => (option.label ? option : { ...option, label: presetPersonaName ?? option.value })),
    [selectedPersonas, presetPersonaName],
  );
  const [departments, setDepartments] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [direction, setDirection] = useState<DirectionFilter>('all');
  const [photo, setPhoto] = useState<AccessEventEntry | null>(null);
  const links = useMemo(() => ({ personas: canViewPersonas, devices: canViewDevices }), [canViewPersonas, canViewDevices]);

  const params: AccessEventsListParams = useMemo(
    () => ({
      from: from ? new Date(from).toISOString() : undefined,
      to: to ? new Date(to).toISOString() : undefined,
      devices,
      personas: personas.map((option) => option.value),
      departments,
      categories: categories as AccessEventCategory[],
      direction: direction === 'all' ? undefined : direction,
    }),
    [from, to, devices, personas, departments, categories, direction],
  );

  const query = useInfiniteQuery({
    queryKey: queryKeys.accessEvents.list(params),
    queryFn: ({ pageParam }) => accessEventsApi.list({ ...params, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.nextCursor
        ? `${lastPage.nextCursor.occurredAt}|${lastPage.nextCursor.deviceId}|${lastPage.nextCursor.serialNo}`
        : undefined,
  });

  const rows = query.data?.pages.flatMap((page) => page.items) ?? [];

  // «Новых событий: N». Сигнал accessEvents.appended не несёт ни числа
  // проходов, ни устройства (шаг 103, троттлинг 1 с на все устройства),
  // поэтому считать сигналы, как журнал действий считает события, нельзя —
  // вышло бы число секунд с проходами, да ещё и мимо фильтров. Сигнал
  // перечитывает первую страницу тех же фильтров отдельным ключом (карта
  // SSE), а N — строки этой страницы, которых нет в показанном списке.
  // Сам список не подменяется, пока оператор не нажмёт кнопку (как в журнале).
  //
  // initialData + staleTime: Infinity — при открытии страницы проверка не
  // запрашивается (первую страницу только что прочитал сам список); первый
  // запрос — по первому сигналу.
  //
  // Проход, пришедший с опозданием (догон после обрыва связи) со временем
  // ниже первой страницы, в N не попадает: он встанет в список на своё
  // место по времени, а не наверх, и увидится при следующем перечитывании.
  const newer = useQuery({
    queryKey: queryKeys.accessEvents.newer(params),
    queryFn: (): Promise<AccessEventsPage | null> => accessEventsApi.list(params),
    initialData: null,
    staleTime: Infinity,
  });

  const shown = useMemo(() => new Set(rows.map(rowKey)), [rows]);
  const newRows = newer.data?.items.filter((entry) => !shown.has(rowKey(entry))) ?? [];
  // Вся страница проверки новая — за ней могут быть ещё.
  const moreNew = newRows.length > 0 && newRows.length === newer.data?.items.length && newer.data.nextCursor !== null;

  const showNewEvents = () => void queryClient.refetchQueries({ queryKey: queryKeys.accessEvents.list(params), exact: true });

  return (
    <Stack gap="md">
      <PageHeader title={MESSAGES.title} />

      <Card padding="md">
        <Group align="flex-start" gap="sm">
          <TextInput
            label={MESSAGES.filterFrom}
            type="datetime-local"
            description={MESSAGES.filterFromHint}
            inputWrapperOrder={['label', 'input', 'description']}
            value={from}
            onChange={(event) => setFrom(event.currentTarget.value)}
          />
          <TextInput
            label={MESSAGES.filterTo}
            type="datetime-local"
            value={to}
            onChange={(event) => setTo(event.currentTarget.value)}
          />
          <DeviceFilter value={devices} onChange={setDevices} />
          <PersonaFilter value={personas} onChange={setPersonas} />
          <DepartmentFilter value={departments} onChange={setDepartments} />
          <MultiSelect
            label={MESSAGES.filterCategories}
            placeholder={categories.length ? undefined : MESSAGES.filterAny}
            data={CATEGORY_OPTIONS}
            value={categories}
            onChange={setCategories}
            clearable
            w={220}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {MESSAGES.columnDirection}
            </Text>
            <SegmentedControl
              value={direction}
              onChange={(value) => setDirection(value as DirectionFilter)}
              data={[
                { value: 'all', label: MESSAGES.directionAll },
                { value: 'in', label: MESSAGES.directionIn },
                { value: 'out', label: MESSAGES.directionOut },
              ]}
            />
          </Stack>
        </Group>
      </Card>

      {newRows.length > 0 && (
        <Button variant="light" onClick={showNewEvents} loading={query.isRefetching && !query.isFetchingNextPage}>
          {MESSAGES.newEventsAvailable(newRows.length, moreNew)}
        </Button>
      )}

      {query.isError && (
        <Alert color="red" title={MESSAGES.loadError}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={960} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{MESSAGES.columnTime}</Table.Th>
                <Table.Th>{MESSAGES.columnEvent}</Table.Th>
                <Table.Th>{MESSAGES.columnPersona}</Table.Th>
                <Table.Th>{MESSAGES.columnDepartment}</Table.Th>
                <Table.Th>{MESSAGES.columnDevice}</Table.Th>
                <Table.Th>{MESSAGES.columnDirection}</Table.Th>
                <Table.Th>{MESSAGES.columnPhoto}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((entry) => (
                <AccessEventRow key={rowKey(entry)} entry={entry} links={links} onPhoto={setPhoto} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      {query.isPending && (
        <Group justify="center">
          <Loader />
        </Group>
      )}

      {rows.length === 0 && query.isSuccess && (
        <EmptyBlock icon={<IconDoor size={22} />} title={MESSAGES.empty} />
      )}

      {query.hasNextPage && (
        <Button variant="default" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {MESSAGES.loadMore}
        </Button>
      )}

      <Modal opened={photo !== null} onClose={() => setPhoto(null)} title={MESSAGES.photoTitle} size="lg" centered>
        {photo?.photoUrl && (
          <Stack gap="xs">
            <Image src={photo.photoUrl} alt={MESSAGES.photoTitle} radius="sm" mah="70vh" fit="contain" />
            <Text size="sm" c="dimmed">
              {formatDateTime(photo.occurredAt)} · {photo.deviceName}
              {photo.personaName ? ` · ${photo.personaName}` : ''}
            </Text>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

/**
 * Ссылки на сотрудника и устройство — только тому, кто может их открыть:
 * `accessEvents.view` не включает ни `personas.view`, ни `devices.view`, и
 * без них ссылка вела бы на «Недостаточно прав». Имя остаётся текстом.
 */
interface RowLinks {
  personas: boolean;
  devices: boolean;
}

function AccessEventRow({
  entry,
  links,
  onPhoto,
}: {
  entry: AccessEventEntry;
  links: RowLinks;
  onPhoto: (entry: AccessEventEntry) => void;
}) {
  const deviceId = entry.deviceId;
  return (
    <Table.Tr>
      <Table.Td>
        <Text size="sm">{formatDateTime(entry.occurredAt)}</Text>
        {entry.deviceReportedAt && (
          <Text size="xs" c="dimmed">
            {MESSAGES.deviceReportedAt(formatDateTime(entry.deviceReportedAt))}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        {/* Текст, а не Badge: бейдж обрезает длинные названия каталога многоточием. */}
        <Text size="sm" c={SEVERITY_COLORS[entry.severity]} fw={entry.severity === 'info' ? undefined : 600} title={entry.code}>
          {entry.title}
        </Text>
      </Table.Td>
      <Table.Td>
        <PersonaCell entry={entry} link={links.personas} />
      </Table.Td>
      <Table.Td>{entry.departmentName ?? UI_MESSAGES.common.emptyValue}</Table.Td>
      <Table.Td>
        {links.devices ? (
          <Anchor renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId }} />}>
            {entry.deviceName}
          </Anchor>
        ) : (
          entry.deviceName
        )}
      </Table.Td>
      <Table.Td>
        {entry.direction === 'in'
          ? MESSAGES.directionIn
          : entry.direction === 'out'
            ? MESSAGES.directionOut
            : UI_MESSAGES.common.emptyValue}
      </Table.Td>
      <Table.Td>
        <PhotoCell entry={entry} onPhoto={onPhoto} />
      </Table.Td>
    </Table.Tr>
  );
}

/**
 * Кто прошёл. Сотрудник — ссылкой на карточку (удалённый — тоже: карточка
 * покажет, что он в корзине). Нет в системе — имя или номер с терминала.
 * Номер карты — отдельной строкой: по нему видно, чем прошли.
 */
function PersonaCell({ entry, link }: { entry: AccessEventEntry; link: boolean }) {
  const card = entry.cardNo && (
    <Text size="xs" c="dimmed">
      {MESSAGES.card(entry.cardNo)}
    </Text>
  );

  if (entry.personaId !== null && entry.personaName !== null) {
    const personaId = entry.personaId;
    return (
      <>
        <Group gap={6} wrap="nowrap">
          {link ? (
            <Anchor
              size="sm"
              // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
              renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId }} />}
            >
              {entry.personaName}
            </Anchor>
          ) : (
            <Text size="sm">{entry.personaName}</Text>
          )}
          {entry.personaDeleted && (
            <Badge size="xs" color="gray" variant="light">
              {MESSAGES.personaDeleted}
            </Badge>
          )}
        </Group>
        {card}
      </>
    );
  }

  const stranger = entry.deviceUserName ?? (entry.employeeNo ? MESSAGES.employeeNo(entry.employeeNo) : null);
  if (stranger === null) return card || UI_MESSAGES.common.emptyValue;

  return (
    <>
      <Text size="sm">
        {stranger}{' '}
        <Text span size="xs" c="dimmed">
          ({MESSAGES.unknownPerson})
        </Text>
      </Text>
      {card}
    </>
  );
}

/**
 * Кадр открывается по кнопке, а не миниатюрой в строке: полсотни кадров по
 * ~30 КБ на каждую страницу — лишняя нагрузка на Pi ради картинок, которые
 * обычно не смотрят.
 */
function PhotoCell({ entry, onPhoto }: { entry: AccessEventEntry; onPhoto: (entry: AccessEventEntry) => void }) {
  if (entry.photoUrl) {
    return (
      <Button variant="subtle" size="compact-sm" onClick={() => onPhoto(entry)}>
        {MESSAGES.showPhoto}
      </Button>
    );
  }
  if (entry.photoExpired) {
    return (
      <Text size="xs" c="dimmed">
        {MESSAGES.photoExpired}
      </Text>
    );
  }
  return UI_MESSAGES.common.emptyValue;
}

/**
 * Фильтры по справочникам берут их списки под своими правами. Нет права —
 * фильтра нет: выпадающий список, который всегда пуст, был бы молчаливым
 * тупиком (как типы в журнале действий, шаг 43).
 */
function DeviceFilter({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const allowed = usePermission('devices.view');
  const devices = useQuery({ queryKey: queryKeys.devices.all, queryFn: devicesApi.list, enabled: allowed });
  if (!allowed) return null;

  return (
    <MultiSelect
      label={MESSAGES.filterDevices}
      placeholder={value.length ? undefined : MESSAGES.filterAny}
      data={(devices.data ?? []).map((device) => ({ value: device.id, label: device.name }))}
      value={value}
      onChange={onChange}
      searchable
      clearable
      w={220}
    />
  );
}

function DepartmentFilter({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const allowed = usePermission('departments.view');
  const departments = useQuery({ queryKey: queryKeys.departments.all, queryFn: departmentsApi.list, enabled: allowed });
  if (!allowed) return null;

  const options = departments.data
    ? flattenDepartmentTree(buildDepartmentTree(departments.data)).map(({ item, level }) => ({
        value: item.id,
        label: item.name,
        level,
      }))
    : [];

  return (
    <MultiSelect
      label={MESSAGES.filterDepartments}
      description={MESSAGES.filterDepartmentsHint}
      placeholder={value.length ? undefined : MESSAGES.filterAny}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      clearable
      w={240}
      // Отступ по уровню — через renderOption, как в фильтре сотрудников (шаг 64).
      renderOption={({ option }) => {
        const level = (option as { level?: number }).level ?? 0;
        return <span style={{ paddingLeft: level * 16 }}>{option.label}</span>;
      }}
    />
  );
}

/**
 * Сотрудники ищутся на сервере по мере ввода: всех (тысячи) в выпадающий
 * список не загрузить. Выбранные хранятся с подписями — иначе выбранный
 * исчез бы из поля, как только новый поиск перестанет его находить.
 */
function PersonaFilter({ value, onChange }: { value: Option[]; onChange: (value: Option[]) => void }) {
  const allowed = usePermission('personas.view');
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const params = { q, page: 1, pageSize: 25 };
  const found = useQuery({
    queryKey: queryKeys.personas.list(params),
    queryFn: () => personasApi.list(params),
    enabled: allowed && q.length > 0,
  });
  if (!allowed) return null;

  const options = new Map(value.map((option) => [option.value, option]));
  for (const persona of found.data?.items ?? []) {
    if (!options.has(persona.id)) options.set(persona.id, { value: persona.id, label: persona.fio });
  }

  return (
    <MultiSelect
      label={MESSAGES.filterPersonas}
      placeholder={value.length ? undefined : MESSAGES.filterPersonasPlaceholder}
      data={[...options.values()]}
      value={value.map((option) => option.value)}
      onChange={(ids) => onChange(ids.map((id) => options.get(id)!))}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      // Поиск уже сделал сервер (ФИО, табельный номер) — не фильтровать его выдачу повторно по подписи.
      filter={({ options: all }) => all}
      clearable
      w={260}
    />
  );
}

/**
 * `key` по начальному фильтру: переход из одной карточки в журнал, затем из
 * другой (или пункт меню без параметров) меняет только search, а роутер
 * страницу не перемонтирует — состояние фильтров осталось бы от прошлой ссылки.
 */
function AccessEventsRouteComponent() {
  const search = accessEventsRoute.useSearch();
  return (
    <PermissionGate permission="accessEvents.view" fallback={<NoAccess />}>
      <AccessEventsPage key={`${search.persona ?? ''}|${search.device ?? ''}`} preset={search} />
    </PermissionGate>
  );
}

export const accessEventsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/access-events',
  validateSearch: (search): AccessEventsSearch => accessEventsSearchSchema.parse(search),
  component: AccessEventsRouteComponent,
});
