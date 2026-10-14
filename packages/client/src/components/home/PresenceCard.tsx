import { Alert, Anchor, Button, Center, Group, Loader, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { presenceApi } from '../../api/presence';
import type { ReportQueryParams } from '../../api/reports';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconPresence, IconRun } from '../icons';
import { useReportPdf } from '../reports/useReportPdf';

const T = UI_MESSAGES.presence;

/** Сколько зон показывать поимённо; остальные — на табло. */
const TOP_ZONES = 3;
/** Страховка без SSE, как у табло. */
const REFETCH_MS = 60_000;

const EVACUATION_PARAMS: ReportQueryParams = {};

/**
 * Кто на объекте — на главной (шаг 146, под `reports.view`): общее число,
 * три самые людные зоны, ссылка на табло и эвакуационный список одной
 * кнопкой. Живое: `GET /presence/summary` под ключом ['presence', …].
 */
export function PresenceCard() {
  const summary = useQuery({ queryKey: queryKeys.presence.summary, queryFn: presenceApi.summary, refetchInterval: REFETCH_MS });
  const evacuation = useReportPdf('evacuation', EVACUATION_PARAMS);
  const data = summary.data;

  const boardLink = (
    <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/presence" />}>
      {T.openBoard}
    </Anchor>
  );

  return (
    <SectionCard title={T.cardTitle} icon={<IconPresence size={16} />} aside={boardLink}>
      {summary.isPending && (
        <Center py="md">
          <Loader size="sm" />
        </Center>
      )}

      {summary.isError && (
        <Alert color="red" title={summary.error.message}>
          <Button variant="default" size="xs" onClick={() => void summary.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {data && (
        <Stack gap="xs">
          {data.zones.length === 0 ? (
            <Text size="sm" c="dimmed">
              {T.noZones}
            </Text>
          ) : (
            <>
              <Text size="sm" fw={600}>
                {data.total > 0 ? T.onSite(data.total) : T.empty}
              </Text>
              {data.zones
                .filter((zone) => zone.count > 0)
                .slice(0, TOP_ZONES)
                .map((zone) => (
                  <Group key={zone.territoryId} justify="space-between" gap="xs" wrap="nowrap">
                    <Anchor
                      size="sm"
                      truncate
                      renderRoot={(props) => <Link {...props} to="/presence" search={{ zone: zone.territoryId }} />}
                    >
                      {zone.name}
                    </Anchor>
                    <Text size="sm" fw={600}>
                      {zone.count.toLocaleString('ru-RU')}
                    </Text>
                  </Group>
                ))}
            </>
          )}
          <Group>
            <Button
              variant="default"
              size="xs"
              leftSection={<IconRun size={14} />}
              loading={evacuation.isPending}
              onClick={() => evacuation.mutate()}
            >
              {T.evacuationShort}
            </Button>
          </Group>
        </Stack>
      )}
    </SectionCard>
  );
}
