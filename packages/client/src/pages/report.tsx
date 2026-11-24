import { Alert, Button, Card, Drawer, Group, Loader, Stack, Text } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { REPORT_CATALOG, REPORT_MESSAGES, UI_MESSAGES, type ReportType } from '@reflex/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo } from 'react';
import { ApiError } from '../api/client';
import { reportPresetsApi, reportsApi } from '../api/reports';
import { PermissionGate } from '../components/PermissionGate';
import { BackButton } from '../components/common/BackButton';
import { NoAccess } from '../components/common/NoAccess';
import { NotFoundPage } from '../components/common/NotFoundPage';
import { PageHeader } from '../components/common/PageHeader';
import { IconDownload, IconFilter } from '../components/icons';
import { ReportParamsForm } from '../components/reports/ReportParamsForm';
import { ReportView, ReportViewSkeleton } from '../components/reports/ReportView';
import { SavePresetButton } from '../components/reports/SavePresetButton';
import { reportParamCount, reportQueryParams, sameReportSearch, type ReportSearch } from '../components/reports/report-search';
import { useReportPdf } from '../components/reports/useReportPdf';
import { queryKeys } from '../lib/query-keys';
import { reportRoute } from '../routes/reports';

const T = UI_MESSAGES.reports;

/** Результат свежий полминуты: вернулся на экран — без перезапроса; SSE отчёт не трогает. */
const RESULT_STALE_MS = 30_000;

/**
 * Экран отчёта (шаг 144) — общий для всех отчётов: параметры из URL →
 * запрос → `ReportView`. Открытие по ссылке или из каталога строит отчёт
 * сразу; правка параметров — только по «Сформировать».
 */
function ReportPage({ type }: { type: ReportType }) {
  const urlSearch = reportRoute.useSearch();
  const navigate = useNavigate({ from: reportRoute.fullPath });
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const [paramsOpened, { open: openParams, close: closeParams }] = useDisclosure();
  const meta = REPORT_CATALOG[type];
  const messages = REPORT_MESSAGES.types[type];
  // `archive=1` у отчёта «на сейчас» (ссылка, набранная руками) сервер отбил бы 400 — отбрасываем.
  const search = useMemo(
    () => (meta.archivable || urlSearch.archive === undefined ? urlSearch : { ...urlSearch, archive: undefined }),
    [meta.archivable, urlSearch],
  );

  const params = useMemo(() => reportQueryParams(search), [search]);
  const query = useQuery({
    queryKey: queryKeys.reports.result(type, params),
    queryFn: () => reportsApi.run(type, params),
    staleTime: RESULT_STALE_MS,
    placeholderData: keepPreviousData,
  });
  const pdf = useReportPdf(type, params);
  // Открыт из сохранённого отчёта (шаг 147): чужой или удалённый набор — 404, экран работает как без него.
  const presetQuery = useQuery({
    queryKey: queryKeys.reportPresets.detail(search.preset ?? ''),
    queryFn: () => reportPresetsApi.get(search.preset ?? ''),
    enabled: search.preset !== undefined,
    retry: false,
  });
  const preset = search.preset !== undefined && presetQuery.data?.reportType === type ? presetQuery.data : undefined;

  const submit = (next: ReportSearch) => {
    closeParams();
    // Набор остаётся открытым: новые параметры — его несохранённые изменения.
    next = { ...next, preset: search.preset };
    // Те же параметры — пересчитать (данные могли прибавиться), а не «перейти» на тот же адрес.
    if (sameReportSearch(next, search)) void query.refetch();
    else void navigate({ search: next });
  };

  // key: форма монтируется заново на новые параметры из URL («Назад», ссылка) — черновик с ними совпадает.
  const form = (
    <ReportParamsForm key={JSON.stringify(params)} meta={meta} search={search} onSubmit={submit} compact={narrow} />
  );
  const error = query.error;

  return (
    <Stack gap="md">
      <PageHeader
        above={
          <>
            <BackButton onClick={() => void navigate({ to: '/reports' })}>{T.back}</BackButton>
            {preset && (
              <Text fw={600} c="brand" truncate>
                {preset.name}
              </Text>
            )}
          </>
        }
        title={messages.title}
        description={messages.description}
        actions={
          <>
            {narrow && (
              <Button variant={reportParamCount(search) > 0 ? 'light' : 'default'} leftSection={<IconFilter size={16} />} onClick={openParams}>
                {T.paramsButton(reportParamCount(search))}
              </Button>
            )}
            <SavePresetButton
              type={type}
              search={search}
              preset={preset}
              onCreated={(created) => void navigate({ search: { ...search, preset: created.id } })}
            />
            <Button variant="default" leftSection={<IconDownload size={16} />} loading={pdf.isPending} onClick={() => pdf.mutate()}>
              {T.downloadPdf}
            </Button>
          </>
        }
      />

      {narrow ? (
        <Drawer opened={paramsOpened} onClose={closeParams} position="bottom" size="auto" title={T.paramsTitle}>
          {form}
        </Drawer>
      ) : (
        <Card padding="md">{form}</Card>
      )}

      {error && (
        <Alert color={error instanceof ApiError && error.code === 'reports.busy' ? 'orange' : 'red'} title={error.message}>
          <Button variant="default" size="xs" onClick={() => void query.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {/* Отчёт с архивом читает карту памяти дольше — строка, чтобы ожидание не казалось зависанием. */}
      {query.isFetching && search.archive === 1 && (
        <Group gap="xs" justify="center">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            {T.archiveLoading}
          </Text>
        </Group>
      )}

      {query.data ? (
        <div className="rx-report-result" data-stale={query.isFetching || undefined}>
          <ReportView
            result={query.data}
            onShowArchive={meta.archivable ? () => void navigate({ search: { ...search, archive: 1 } }) : undefined}
          />
        </div>
      ) : (
        query.isFetching && <ReportViewSkeleton />
      )}
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво; право — отчёта из каталога, неизвестный отчёт — «не найдено». */
export function ReportRouteComponent() {
  const { reportType } = reportRoute.useParams();
  if (!Object.hasOwn(REPORT_CATALOG, reportType)) return <NotFoundPage />;
  const type = reportType as ReportType;

  return (
    <PermissionGate permission={REPORT_CATALOG[type].permission} fallback={<NoAccess />}>
      <ReportPage type={type} />
    </PermissionGate>
  );
}
