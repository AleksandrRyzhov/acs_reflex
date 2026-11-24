import { Alert, Button, Center, Group, Loader, Progress, SimpleGrid, Stack, Text } from '@mantine/core';
import { formatDowntime, UI_MESSAGES, type SystemMetrics, type SystemNetworkInterface } from '@reflex/shared';
import { experimental_streamedQuery as streamedQuery, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { systemApi } from '../../api/system';
import { useFeature } from '../../hooks/useFeature';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { IconClock, IconCpu, IconMemory, IconNetwork, IconSdCard, IconServer } from '../icons';

const T = UI_MESSAGES.system.monitoring;

/**
 * Вкладка «Мониторинг» (ADR-0028): показания сервера в реальном времени.
 *
 * Кадры приходят отдельным потоком, а не через общий SSE: в кэше лежит только
 * последний кадр. Поток открыт, пока компонент смонтирован, — ушли с вкладки,
 * Query обрывает запрос, сервер перестаёт снимать показания. `gcTime: 0` —
 * при возвращении старый кадр не показывается как свежий.
 */
export function SystemMonitoring() {
  const metrics = useQuery({
    queryKey: queryKeys.systemMetrics,
    queryFn: streamedQuery({
      streamFn: ({ signal }) => systemApi.metricsStream(signal),
      reducer: (_previous: SystemMetrics | null, frame: SystemMetrics) => frame,
      initialValue: null,
    }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  if (metrics.isError) {
    return (
      <Alert color="red" title={T.streamLost}>
        <Button variant="default" size="xs" onClick={() => void metrics.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  const data = metrics.data;
  if (!data) {
    return (
      <Center py="xl">
        <Group gap="xs">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">
            {T.connecting}
          </Text>
        </Group>
      </Center>
    );
  }

  return (
    <Stack gap="lg">
      <Text size="sm" c="dimmed">
        {T.hint}
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="lg">
        <CpuCard cpu={data.cpu} />
        <MemoryCard memory={data.memory} swap={data.swap} />
        <DiskCard disk={data.disk} />
        <NetworkCard network={data.network} />
        <ServerCard metrics={data} />
        <EventLoopCard lag={data.eventLoop} />
      </SimpleGrid>
    </Stack>
  );
}

function CpuCard({ cpu }: { cpu: SystemMetrics['cpu'] }) {
  return (
    <SectionCard title={T.cpu} icon={<IconCpu size={16} />} aside={<Text size="sm" c="dimmed">{T.cores(cpu.cores)}</Text>}>
      <Usage percent={cpu.usagePercent} />
      <Stack gap={6}>
        {cpu.loadAverage && (
          <Fact
            label={T.loadAverage}
            value={[cpu.loadAverage.one, cpu.loadAverage.five, cpu.loadAverage.fifteen]
              .map((value) => value.toLocaleString('ru-RU', { minimumFractionDigits: 2 }))
              .join(' / ')}
          />
        )}
        <Fact label={T.temperature} value={cpu.temperatureCelsius === null ? T.unknown : T.celsius(cpu.temperatureCelsius)} />
      </Stack>
    </SectionCard>
  );
}

function MemoryCard({ memory, swap }: { memory: SystemMetrics['memory']; swap: SystemMetrics['swap'] }) {
  return (
    <SectionCard title={T.memory} icon={<IconMemory size={16} />}>
      <Usage percent={percentOf(memory.usedBytes, memory.totalBytes)} caption={T.usedOf(memory.usedBytes, memory.totalBytes)} />
      {swap && <Fact label={T.swap} value={T.usedOf(swap.usedBytes, swap.totalBytes)} />}
    </SectionCard>
  );
}

function DiskCard({ disk }: { disk: SystemMetrics['disk'] }) {
  return (
    <SectionCard title={T.disk} icon={<IconSdCard size={16} />}>
      {disk ? (
        <>
          {/* Как у df: занято от занятого и доступного, резерв root не в счёт. */}
          <Usage
            percent={percentOf(disk.usedBytes, disk.usedBytes + disk.freeBytes)}
            caption={T.usedOf(disk.usedBytes, disk.totalBytes)}
          />
          <Text size="sm" c="dimmed">
            {T.diskFree(disk.freeBytes)}
          </Text>
        </>
      ) : (
        <Text size="sm" c="dimmed">
          {T.unknown}
        </Text>
      )}
    </SectionCard>
  );
}

function NetworkCard({ network }: { network: SystemNetworkInterface[] | null }) {
  return (
    <SectionCard title={T.network} icon={<IconNetwork size={16} />}>
      {network === null && (
        <Text size="sm" c="dimmed">
          {T.networkUnavailable}
        </Text>
      )}
      {network?.length === 0 && (
        <Text size="sm" c="dimmed">
          {T.networkNone}
        </Text>
      )}
      {network?.map((item) => <NetworkInterfaceRow key={item.name} item={item} />)}
    </SectionCard>
  );
}

function NetworkInterfaceRow({ item }: { item: SystemNetworkInterface }) {
  const busiest = Math.max(item.rxBytesPerSecond ?? 0, item.txBytesPerSecond ?? 0) * 8;
  const known = item.rxBytesPerSecond !== null || item.txBytesPerSecond !== null;
  const percent = item.linkSpeedBitsPerSecond && known ? percentOf(busiest, item.linkSpeedBitsPerSecond) : null;
  return (
    <Stack gap={6}>
      <Group justify="space-between" gap="xs">
        <Text size="sm" fw={600}>
          {item.name}
        </Text>
        <Text size="xs" c="dimmed">
          {item.linkSpeedBitsPerSecond ? T.linkSpeed(item.linkSpeedBitsPerSecond) : T.linkUnknown}
        </Text>
      </Group>
      {item.linkSpeedBitsPerSecond !== null && <Usage percent={percent} />}
      <SimpleGrid cols={2} spacing="xs">
        <Fact label={T.receive} value={bitRate(item.rxBytesPerSecond)} />
        <Fact label={T.transmit} value={bitRate(item.txBytesPerSecond)} />
      </SimpleGrid>
    </Stack>
  );
}

function ServerCard({ metrics }: { metrics: SystemMetrics }) {
  return (
    <SectionCard title={T.server} icon={<IconServer size={16} />}>
      <Stack gap={6}>
        <Fact label={T.processMemory} value={T.bytes(metrics.process.rssBytes)} />
        <Fact label={T.processUptime} value={formatDowntime(metrics.process.uptimeSeconds * 1000)} />
        <Fact label={T.systemUptime} value={formatDowntime(metrics.systemUptimeSeconds * 1000)} />
      </Stack>
    </SectionCard>
  );
}

/**
 * Отзывчивость (шаг 252): насколько цикл событий сервера запаздывает. Крупно —
 * худшее за минуту; цвет по порогу, число написано текстом (не только цветом).
 */
function EventLoopCard({ lag }: { lag: SystemMetrics['eventLoop'] }) {
  const intercom = useFeature('intercom');
  return (
    <SectionCard title={T.eventLoop} icon={<IconClock size={16} />}>
      {lag ? (
        <Stack gap={6}>
          <Group justify="space-between" align="baseline" gap="xs">
            <Text fz={28} fw={600} lh={1} c={lagColor(lag.maxMs)} className="rx-metric">
              {T.milliseconds(lag.maxMs)}
            </Text>
            <Text size="sm" c="dimmed">
              {T.eventLoopWorst}
            </Text>
          </Group>
          <Fact label={T.eventLoopP99} value={T.milliseconds(lag.p99Ms)} />
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          {T.eventLoopPending}
        </Text>
      )}
      <Text size="sm" c="dimmed">
        {intercom ? T.eventLoopHint : T.eventLoopHintNoIntercom}
      </Text>
    </SectionCard>
  );
}

/** Крупный процент и полоса; цвет — по порогу, сам процент написан текстом (не только цветом). */
function Usage({ percent, caption }: { percent: number | null; caption?: ReactNode }) {
  return (
    <Stack gap={6}>
      <Group justify="space-between" align="baseline" gap="xs">
        <Text fz={28} fw={600} lh={1} className="rx-metric">
          {percent === null ? T.unknown : T.percent(percent)}
        </Text>
        {caption && (
          <Text size="sm" c="dimmed">
            {caption}
          </Text>
        )}
      </Group>
      <Progress value={percent ?? 0} color={usageColor(percent)} size="md" aria-hidden />
    </Stack>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Group gap={6} wrap="nowrap" align="baseline">
      <Text size="sm" c="dimmed">
        {label}:
      </Text>
      <Text size="sm" className="rx-metric">
        {value}
      </Text>
    </Group>
  );
}

function percentOf(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.min(100, Math.round((part / whole) * 1000) / 10);
}

function usageColor(percent: number | null): string {
  if (percent === null || percent < 75) return 'brand';
  return percent < 90 ? 'orange' : 'red';
}

/** Порог 20 мс — тот же, что у решения про домофонию (stage7, шаг 255); 100 мс — заметно глазом. */
function lagColor(ms: number): string | undefined {
  if (ms < 20) return undefined;
  return ms < 100 ? 'orange' : 'red';
}

function bitRate(bytesPerSecond: number | null): string {
  return bytesPerSecond === null ? T.unknown : T.bitsPerSecond(bytesPerSecond * 8);
}
