import { Alert, Button, Card, Group, Skeleton, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { UI_MESSAGES } from '@reflex/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { presenceApi, type PresenceParams } from '../api/presence';
import type { ReportQueryParams } from '../api/reports';
import { PermissionGate } from '../components/PermissionGate';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { IconDownload, IconMapPin, IconPresence, IconRun, IconSearch } from '../components/icons';
import { DepartmentPicker } from '../components/pickers/ScopePickers';
import { PresenceList, presenceRowKey } from '../components/presence/PresenceList';
import { ZoneTiles, ZoneTilesSkeleton } from '../components/presence/ZoneTiles';
import { useFreshKeys, useNow } from '../components/presence/presence-time';
import { useReportPdf } from '../components/reports/useReportPdf';
import { usePermission } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';
import { presenceRoute } from '../routes/presence';
import { splitDepartments, type PresenceSearch } from '../routes/presence.search';

const T = UI_MESSAGES.presence;

/** Свежесть снимка: SSE будит табло на каждый проход, повтор в пределах 5 с не нужен. */
const STALE_MS = 5_000;
/** Страховка без SSE и пересчёт «дольше суток» сервером. */
const REFETCH_MS = 60_000;
/** «Внутри 5 ч 12 мин» — локальным таймером, без запроса. */
const TICK_MS = 30_000;

/** Эвакуационный список — всегда по всему объекту: фильтры экрана не применяются. */
const EVACUATION_PARAMS: ReportQueryParams = {};

/**
 * Табло «Кто на объекте» (шаг 146): кто сейчас внутри и в какой зоне.
 * Обновляется само — по SSE на каждый проход (`SSE_INVALIDATION_MAP`).
 * Зона фильтрует на клиенте (счётчики плашек — по всем зонам), подразделения
 * уходят в запрос; поиск по ФИО — по уже показанным строкам.
 */
function PresencePage() {
  const search = presenceRoute.useSearch();
  const navigate = useNavigate({ from: presenceRoute.fullPath });
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const personaLinks = usePermission('personas.view');
  const [text, setText] = useState('');
  const now = useNow(TICK_MS);

  const params: PresenceParams = useMemo(() => ({ departments: search.department }), [search.department]);
  const query = useQuery({
    queryKey: queryKeys.presence.snapshot(params),
    queryFn: () => presenceApi.snapshot(params),
    staleTime: STALE_MS,
    refetchInterval: REFETCH_MS,
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  // Зона из ссылки, которой нет в ответе (скрыта и пуста, удалена) — как «Все зоны».
  const zone = data?.zones.some((item) => item.territoryId === search.zone) ? search.zone : undefined;
  const zoneNames = useMemo(() => new Map((data?.zones ?? []).map((item) => [item.territoryId, item.name])), [data]);

  const keys = useMemo(() => data?.people.map(presenceRowKey), [data]);
  const fresh = useFreshKeys(keys, query.isPlaceholderData ? null : (search.department ?? ''));

  const people = useMemo(() => {
    const needle = text.trim().toLocaleLowerCase('ru');
    return (data?.people ?? []).filter(
      (person) =>
        (zone === undefined || person.territoryId === zone) && (!needle || person.name.toLocaleLowerCase('ru').includes(needle)),
    );
  }, [data, zone, text]);

  const pdfParams: ReportQueryParams = useMemo(
    () => ({ departments: search.department, territories: zone === undefined ? undefined : String(zone) }),
    [search.department, zone],
  );
  const pdf = useReportPdf('presence', pdfParams);
  const evacuation = useReportPdf('evacuation', EVACUATION_PARAMS);

  // replace: щелчок по плашке — не отдельный шаг истории «Назад».
  const change = (patch: Partial<PresenceSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const noZones = data !== undefined && data.zones.length === 0;

  return (
    <Stack gap="md">
      <PageHeader
        title={T.title}
        description={T.description}
        actions={
          <>
            <Tooltip label={T.evacuationHint}>
              <Button leftSection={<IconRun size={16} />} loading={evacuation.isPending} onClick={() => evacuation.mutate()}>
                {T.evacuation}
              </Button>
            </Tooltip>
            <Button variant="default" leftSection={<IconDownload size={16} />} loading={pdf.isPending} onClick={() => pdf.mutate()}>
              {T.downloadPdf}
            </Button>
          </>
        }
      />

      {query.isError && (
        <Alert color="red" title={query.error.message}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {query.isPending && <PresenceSkeleton />}

      {noZones && (
        <EmptyBlock
          icon={<IconMapPin size={22} />}
          title={T.noZones}
          description={T.noZonesHint}
          action={
            <PermissionGate permission="territories.view">
              <Button variant="default" renderRoot={(props) => <Link {...props} to="/territories" />}>
                {T.openTerritories}
              </Button>
            </PermissionGate>
          }
        />
      )}

      {data && !noZones && (
        <>
          <ZoneTiles zones={data.zones} total={data.people.length} selected={zone} onSelect={(next) => change({ zone: next })} />

          <Card padding="md">
            <Group align="flex-start" gap="md" grow={!narrow} wrap="wrap">
              <TextInput
                label={T.search}
                placeholder={T.searchPlaceholder}
                leftSection={<IconSearch size={16} />}
                value={text}
                onChange={(event) => setText(event.currentTarget.value)}
                w={narrow ? '100%' : undefined}
              />
              <div style={{ flex: 1, minWidth: narrow ? '100%' : 0 }}>
                <DepartmentPicker
                  label={T.departments}
                  placeholder={T.departmentsPlaceholder}
                  value={splitDepartments(search)}
                  onChange={(ids) => change({ department: ids.length ? ids.join(',') : undefined })}
                />
              </div>
            </Group>
          </Card>

          {data.exitButtonOnlyDoors.length > 0 && (
            <Alert color="orange" variant="light">
              {T.exitButtonOnly(data.exitButtonOnlyDoors.map((door) => door.name))}
            </Alert>
          )}

          {people.length > 0 ? (
            <div className="rx-report-result" data-stale={query.isPlaceholderData || undefined}>
              <PresenceList
                people={people}
                zoneNames={zone === undefined ? zoneNames : null}
                fresh={fresh}
                now={now}
                personaLinks={personaLinks}
                narrow={narrow}
              />
            </div>
          ) : text.trim() ? (
            <EmptyBlock icon={<IconSearch size={22} />} title={T.emptySearch} description={T.emptySearchHint} />
          ) : (
            <EmptyBlock icon={<IconPresence size={22} />} title={T.empty} />
          )}

          <Text size="xs" c="dimmed">
            {T.updatedAt(new Date(data.generatedAt).toLocaleTimeString('ru-RU'))}
          </Text>
        </>
      )}
    </Stack>
  );
}

function PresenceSkeleton() {
  return (
    <Stack gap="md">
      <ZoneTilesSkeleton />
      <Skeleton h={88} radius="lg" />
      <Stack gap={6}>
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} h={36} radius="sm" />
        ))}
      </Stack>
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво; право — как у отчёта «Кто на объекте». */
export function PresenceRouteComponent() {
  return (
    <PermissionGate permission="reports.view" fallback={<NoAccess />}>
      <PresencePage />
    </PermissionGate>
  );
}
