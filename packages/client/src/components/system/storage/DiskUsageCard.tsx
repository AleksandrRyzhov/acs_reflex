import { Alert, ColorSwatch, Divider, Group, Progress, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type StorageOverview, type StorageSettingsValues } from '@reflex/shared';
import { SectionCard } from '../../common/SectionCard';
import { IconAlertTriangle, IconSdCard } from '../../icons';
import { ForecastBlock } from './ForecastBlock';

const T = UI_MESSAGES.system.storage;

/** Меньше — кадры проходов не сохраняются (`lowSpace` хранилища, ADR-0017, п. 7). */
const LOW_SPACE_BYTES = 1024 ** 3;

type PartKey = keyof typeof T.parts;

/**
 * Цвета частей — ключи палитры темы, не статусные: зелёный, оранжевый и
 * красный на экране значат «в норме / внимание / беда» (DESIGN, «Цвета статусов»).
 */
const PART_COLORS: Record<Exclude<PartKey, 'free'>, string> = {
  events: 'brand',
  archive: 'violet',
  passagePhotos: 'teal',
  intercomSnapshots: 'cyan',
  reportOriginals: 'grape',
  other: 'gray',
};

/** Свободное место — дорожка полосы; тот же цвет у квадрата легенды. */
const FREE_COLOR = 'var(--rx-border-strong)';

type Part = { key: PartKey; bytes: number; color: string };

function swatchColor(color: string): string {
  return color.startsWith('var(') ? color : `var(--mantine-color-${color}-filled)`;
}

/**
 * Чем занята карта памяти (шаг 238, ADR-0047, п. 20): журнал, архив, три
 * хранилища файлов, остальное (ОС, база без журнала, логи) и свободное место.
 */
export function DiskUsageCard({
  overview,
  settings,
  draft,
}: {
  overview: StorageOverview;
  /** Сроки для прогноза: введённые в форме (шаг 243). */
  settings: StorageSettingsValues;
  draft: boolean;
}) {
  const { disk, database, files } = overview;
  const known: Part[] = [
    { key: 'events', bytes: database.events.bytes, color: PART_COLORS.events },
    { key: 'archive', bytes: database.archive?.bytes ?? 0, color: PART_COLORS.archive },
    { key: 'passagePhotos', bytes: files.passagePhotos.bytes, color: PART_COLORS.passagePhotos },
    { key: 'intercomSnapshots', bytes: files.intercomSnapshots.bytes, color: PART_COLORS.intercomSnapshots },
    { key: 'reportOriginals', bytes: files.reportOriginals.bytes, color: PART_COLORS.reportOriginals },
  ];

  if (disk === null) {
    return (
      <SectionCard title={T.diskTitle} icon={<IconSdCard size={16} />}>
        <Text size="sm" c="dimmed">
          {T.diskUnavailable}
        </Text>
        <Legend parts={known} total={null} />
      </SectionCard>
    );
  }

  const used = Math.max(0, disk.totalBytes - disk.freeBytes);
  const knownBytes = known.reduce((sum, part) => sum + part.bytes, 0);
  const parts: Part[] = [
    ...known,
    { key: 'other', bytes: Math.max(0, used - knownBytes), color: PART_COLORS.other },
    { key: 'free', bytes: disk.freeBytes, color: FREE_COLOR },
  ];
  const total = disk.totalBytes;

  return (
    <SectionCard
      title={T.diskTitle}
      icon={<IconSdCard size={16} />}
      aside={
        <Text size="sm" c="dimmed">
          {T.diskUsed(used, total)}
        </Text>
      }
    >
      <Stack gap="md">
        <Progress.Root size={18} bg={FREE_COLOR} aria-label={T.diskUsed(used, total)}>
          {parts
            .filter((part) => part.key !== 'free' && part.bytes > 0)
            .map((part) => (
              <Tooltip key={part.key} label={T.partSize(T.parts[part.key], part.bytes)}>
                <Progress.Section value={total > 0 ? (part.bytes / total) * 100 : 0} color={part.color} />
              </Tooltip>
            ))}
        </Progress.Root>

        {disk.freeBytes < LOW_SPACE_BYTES && (
          <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />}>
            {T.lowSpace}
          </Alert>
        )}

        <Legend parts={parts} total={total} />

        <Divider />
        <ForecastBlock overview={overview} freeBytes={disk.freeBytes} settings={settings} draft={draft} />
      </Stack>
    </SectionCard>
  );
}

/** Легенда: часть, размер и доля от объёма карты (`total: null` — объём неизвестен). */
function Legend({ parts, total }: { parts: readonly Part[]; total: number | null }) {
  return (
    <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs" verticalSpacing={6}>
      {parts.map((part) => (
        <Group key={part.key} gap={8} wrap="nowrap" justify="space-between">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <ColorSwatch color={swatchColor(part.color)} size={10} />
            <Text size="sm" truncate>
              {T.parts[part.key]}
            </Text>
          </Group>
          <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            {T.legendValue(part.bytes, total !== null && total > 0 ? part.bytes / total : null)}
          </Text>
        </Group>
      ))}
    </SimpleGrid>
  );
}
