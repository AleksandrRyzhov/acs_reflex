import { Alert, Button, Divider, Group, Image, Loader, Modal, Paper, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { JOURNAL_PAGE_SIZE, UI_MESSAGES, type JournalEntry, type JournalSource } from '@reflex/shared';
import { Link, useNavigate } from '@tanstack/react-router';
import { Fragment, memo, useMemo, useState } from 'react';
import { PermissionGate } from '../components/PermissionGate';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { IconFilter, IconHistory } from '../components/icons';
import { EventCell, PersonaCell, PhotoCell, SourceCell, TimeCell, type JournalLinks } from '../components/journal/JournalCells';
import { ArchiveSkippedAlert } from '../components/journal/ArchiveToggle';
import { JournalActiveFilters } from '../components/journal/JournalActiveFilters';
import { clearFilters, filterCount, journalParams, type JournalSearch } from '../components/journal/journal-search';
import { useJournalFeed } from '../components/journal/useJournalFeed';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';
import { usePermission } from '../hooks/usePermission';
import { usePrependScrollAnchor } from '../hooks/usePrependScrollAnchor';
import { archiveBoundaryInstant, formatArchiveBoundary, formatDateTime } from '../lib/format';
import { journalEntryKey } from '../lib/journal-feed';
import { journalRoute } from '../routes/journal';

const T = UI_MESSAGES.journal;

const SOURCE_OPTIONS: { value: JournalSource | 'all'; label: string }[] = [
  { value: 'all', label: T.sourceAll },
  { value: 'access', label: T.sourceAccess },
  { value: 'operator', label: T.sourceOperator },
  { value: 'system', label: T.sourceSystem },
];

/**
 * Единый журнал событий (ADR-0023): проходы и события терминалов, действия
 * операторов и системы — одна живая лента. Новые события появляются сверху
 * сами, старые подгружаются прокруткой (`useJournalFeed`). Фильтр — в URL
 * (`journal-search.ts`), задаётся на своей странице (`journalFilter.tsx`).
 */
function JournalPage() {
  const search = journalRoute.useSearch();
  const navigate = useNavigate({ from: journalRoute.fullPath });
  const canViewPersonas = usePermission('personas.view');
  const canViewDevices = usePermission('devices.view');
  // Узкий экран (телефон охранника): карточки вместо таблицы — в таблице на 390 px
  // видно только время и обрезанное событие (аудит 2026-10).
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const links: JournalLinks = useMemo(() => ({ personas: canViewPersonas, devices: canViewDevices }), [canViewPersonas, canViewDevices]);
  const [photo, setPhoto] = useState<JournalEntry | null>(null);

  // «Сейчас» скользящего периода — на выбор периода, а не на каждый рендер (journalParams).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [search.period]);
  const params = useMemo(() => journalParams(search, now), [search, now]);

  // Период, закончившийся в прошлом, не пополняется — хвост не запрашивается.
  const live = !params.to || new Date(params.to).getTime() > Date.now();
  const { list: query, rows, fresh } = useJournalFeed(params, live);

  const shown = useMemo(() => new Set(rows.map(journalEntryKey)), [rows]);
  usePrependScrollAnchor(rows[0] && journalEntryKey(rows[0]), (key) => shown.has(key));

  const canLoadMore = query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError;
  const sentinelRef = useInfiniteScroll<HTMLDivElement>(canLoadMore, () => void query.fetchNextPage({ cancelRefetch: false }));

  // replace: каждое касание фильтра — не отдельный шаг истории «Назад».
  const change = (patch: Partial<JournalSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const filters = filterCount(search);

  // Архив (ADR-0047, п. 18): сведения первой страницы — граница и «период дошёл до архива, а он не включён».
  const archive = query.data?.pages[0]?.archive;
  const boundaryText = archive?.boundary ? formatArchiveBoundary(archive.boundary) : null;
  const archiveSkipped = archive?.skipped === true && boundaryText !== null;
  const showArchive = () => change({ archive: 1 });
  // С архивом — разделитель перед первой архивной строкой (строки — новые сверху).
  const archiveStart = useMemo(() => {
    if (search.archive !== 1 || !archive?.boundary) return -1;
    const boundaryMs = archiveBoundaryInstant(archive.boundary).getTime();
    return rows.findIndex((entry) => new Date(entry.occurredAt).getTime() < boundaryMs);
  }, [rows, archive?.boundary, search.archive]);
  const archiveDivider = boundaryText && <Divider label={T.archiveDivider(boundaryText)} labelPosition="center" />;
  const reset = () => void navigate({ search: clearFilters(search), replace: true });

  return (
    <Stack gap="md">
      <PageHeader title={T.title} />

      <Group justify="space-between" gap="sm">
        <SegmentedControl
          data={SOURCE_OPTIONS}
          value={search.src ?? 'all'}
          onChange={(value) => change({ src: value === 'all' ? undefined : (value as JournalSource) })}
        />
        <Group gap="xs">
          {filters > 0 && (
            <Button variant="subtle" color="gray" onClick={reset}>
              {T.resetFilters}
            </Button>
          )}
          <Button
            variant={filters > 0 ? 'light' : 'default'}
            leftSection={<IconFilter size={16} />}
            renderRoot={(props) => <Link {...props} to="/journal/filter" search={search} />}
          >
            {T.filterButton(filters)}
          </Button>
        </Group>
      </Group>

      <JournalActiveFilters search={search} onChange={change} />

      {query.isError && !query.isFetchNextPageError && (
        <Alert color="red" title={T.loadError}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {archiveSkipped && <ArchiveSkippedAlert boundary={boundaryText} onShow={showArchive} />}

      {rows.length > 0 && narrow && (
        <Stack gap="xs">
          {rows.map((entry, index) => (
            <Fragment key={journalEntryKey(entry)}>
              {index === archiveStart && archiveDivider}
              <JournalCard entry={entry} fresh={fresh.has(journalEntryKey(entry))} links={links} onPhoto={setPhoto} />
            </Fragment>
          ))}
        </Stack>
      )}

      {rows.length > 0 && !narrow && (
        <Table.ScrollContainer minWidth={760} type="native">
          {/* Время и кадр — по содержимому; остальное делят доли: колонки расходятся по ширине равномерно, а не прижимаются влево. */}
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th className="rx-col-fit">{T.columnTime}</Table.Th>
                <Table.Th className="rx-col-fit">{T.columnPhoto}</Table.Th>
                <Table.Th w="30%">{T.columnEvent}</Table.Th>
                <Table.Th w="30%">{T.columnPersona}</Table.Th>
                <Table.Th>{T.columnSource}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((entry, index) => (
                <Fragment key={journalEntryKey(entry)}>
                  {index === archiveStart && (
                    <Table.Tr>
                      <Table.Td colSpan={5}>{archiveDivider}</Table.Td>
                    </Table.Tr>
                  )}
                  <JournalRow entry={entry} fresh={fresh.has(journalEntryKey(entry))} links={links} onPhoto={setPhoto} />
                </Fragment>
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
        <EmptyBlock
          icon={<IconHistory size={22} />}
          title={filters > 0 ? T.emptyFiltered : T.empty}
          action={
            filters > 0 ? (
              <Button variant="default" onClick={reset}>
                {T.resetFilters}
              </Button>
            ) : undefined
          }
        />
      )}

      {/* Метка бесконечной прокрутки: подходит к экрану — грузится следующая страница. */}
      <div ref={sentinelRef} />

      {query.isFetchingNextPage && (
        <Group justify="center">
          <Loader size="sm" />
        </Group>
      )}

      {query.isFetchNextPageError && (
        <Group justify="center" gap="sm">
          <Text size="sm" c="red">
            {T.loadError}
          </Text>
          <Button variant="default" size="xs" onClick={() => void query.fetchNextPage()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Group>
      )}

      {/* Период дошёл до архива, а он не включён: лента кончилась не на начале периода. */}
      {query.isSuccess && !query.hasNextPage && archiveSkipped && rows.length > 0 && (
        <Group justify="center" gap="xs">
          <Text size="sm" c="dimmed">
            {T.archiveEndOfList}
          </Text>
          <Button variant="subtle" size="compact-sm" onClick={showArchive}>
            {T.archiveShow}
          </Button>
        </Group>
      )}
      {query.isSuccess && !query.hasNextPage && !archiveSkipped && rows.length > JOURNAL_PAGE_SIZE && (
        <Text size="sm" c="dimmed" ta="center">
          {T.endOfList}
        </Text>
      )}

      <Modal opened={photo !== null} onClose={() => setPhoto(null)} title={T.photoTitle} size="lg" centered>
        {photo?.photoUrl && (
          <Stack gap="xs">
            <Image src={photo.photoUrl} alt={T.photoTitle} radius="sm" mah="70vh" fit="contain" />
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
 * `memo`: новое событие перерисовывает ленту, а не каждую из сотен строк —
 * `entry` из кэша запроса не меняет ссылку, `links` и `onPhoto` стабильны.
 */
const JournalRow = memo(function JournalRow({
  entry,
  fresh,
  links,
  onPhoto,
}: {
  entry: JournalEntry;
  /** Пришла живой лентой — подсветка один раз при появлении. */
  fresh: boolean;
  links: JournalLinks;
  onPhoto: (entry: JournalEntry) => void;
}) {
  return (
    <Table.Tr className={fresh ? 'rx-row-fresh' : undefined}>
      <Table.Td className="rx-col-fit">
        <TimeCell entry={entry} />
      </Table.Td>
      <Table.Td className="rx-col-fit" py={0}>
        <PhotoCell entry={entry} onPhoto={onPhoto} />
      </Table.Td>
      <Table.Td className="rx-col-text">
        <EventCell entry={entry} />
      </Table.Td>
      <Table.Td className="rx-col-nowrap">
        <PersonaCell entry={entry} link={links.personas} />
      </Table.Td>
      <Table.Td className="rx-col-nowrap">
        <SourceCell entry={entry} link={links.devices} />
      </Table.Td>
    </Table.Tr>
  );
});

/** Строка журнала на узком экране: время и кадр сверху, событие, кто и где — столбиком. */
const JournalCard = memo(function JournalCard({
  entry,
  fresh,
  links,
  onPhoto,
}: {
  entry: JournalEntry;
  fresh: boolean;
  links: JournalLinks;
  onPhoto: (entry: JournalEntry) => void;
}) {
  return (
    <Paper withBorder p="sm" className={fresh ? 'rx-card-fresh' : undefined}>
      <Stack gap={6}>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <div>
            <TimeCell entry={entry} />
          </div>
          <PhotoCell entry={entry} onPhoto={onPhoto} />
        </Group>
        <EventCell entry={entry} />
        <PersonaCell entry={entry} link={links.personas} empty={null} />
        <SourceCell entry={entry} link={links.devices} />
      </Stack>
    </Paper>
  );
});

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function JournalRouteComponent() {
  return (
    <PermissionGate permission="journal.view" fallback={<NoAccess />}>
      <JournalPage />
    </PermissionGate>
  );
}
