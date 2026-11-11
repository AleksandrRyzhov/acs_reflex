import { Alert, Badge, Button, Center, Group, List, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { HEALTH_URGENT_PROBLEMS, UI_MESSAGES, formatDowntime, type HealthStatus } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { healthApi } from '../../api/health';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconAlertTriangle, IconShieldCheck } from '../icons';

const T = UI_MESSAGES.home;

/** Раз в минуту: health — снимок, а не событие, SSE его не будит. */
const REFRESH_MS = 60_000;

const STATUS_COLORS: Record<HealthStatus, string> = { ok: 'green', degraded: 'orange', down: 'red' };

/**
 * Состояние системы (шаг 81): статус health, список проблем словами, версия,
 * время работы, база и место на диске. Видно всем вошедшим — health и так
 * публичен, а оператору важно знать, что с системой что-то не так.
 */
export function SystemStatusCard() {
  const health = useQuery({ queryKey: queryKeys.health, queryFn: healthApi.get, refetchInterval: REFRESH_MS });
  const data = health.data;

  return (
    <SectionCard
      title={T.serverStatus}
      icon={<IconShieldCheck size={16} />}
      aside={
        data && (
          <Badge color={STATUS_COLORS[data.status]} variant="light" miw="max-content">
            {T.statuses[data.status]}
          </Badge>
        )
      }
    >
      {health.isPending && (
        <Center py="md">
          <Loader size="sm" />
        </Center>
      )}

      {health.isError && (
        <Alert color="red" title={T.serverUnavailable}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{health.error.message}</Text>
            <Button variant="default" size="xs" onClick={() => void health.refetch()}>
              {UI_MESSAGES.common.retry}
            </Button>
          </Stack>
        </Alert>
      )}

      {data && (
        <Stack gap="sm">
          {data.problems.length > 0 && (
            <List spacing={4} size="sm" icon={<IconAlertTriangle size={14} color={`var(--mantine-color-${STATUS_COLORS[data.status]}-6)`} />}>
              {data.problems.map((problem) => (
                // Срочные (место кончается, база молчит) — красным даже при «работает с замечаниями» (шаг 242).
                <List.Item
                  key={problem}
                  c={HEALTH_URGENT_PROBLEMS.includes(problem) ? 'red' : undefined}
                  icon={
                    HEALTH_URGENT_PROBLEMS.includes(problem) ? (
                      <IconAlertTriangle size={14} color="var(--mantine-color-red-6)" />
                    ) : undefined
                  }
                >
                  {T.problems[problem]}
                </List.Item>
              ))}
            </List>
          )}
          <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs" verticalSpacing={6}>
            <Fact label={T.version} value={data.version} />
            <Fact label={T.uptime} value={formatDowntime(data.uptimeSeconds * 1000)} />
            <Fact
              label={T.database}
              value={data.database.latencyMs !== null ? T.databaseLatency(data.database.latencyMs) : T.problems['database.unavailable']}
            />
            {data.disk.freeBytes !== null && <Fact label={T.freeSpace} value={T.gigabytes(data.disk.freeBytes)} />}
            {data.backup?.lastSuccessAt && <Fact label={T.lastBackup} value={formatDateTime(data.backup.lastSuccessAt)} />}
          </SimpleGrid>
        </Stack>
      )}
    </SectionCard>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    // Значение уходит на следующую строку, если не помещается в половину карточки (дата копии).
    <Group gap={6} wrap="wrap" align="baseline" style={{ rowGap: 0 }}>
      <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {label}:
      </Text>
      <Text size="sm" style={{ whiteSpace: 'nowrap' }}>
        {value}
      </Text>
    </Group>
  );
}
