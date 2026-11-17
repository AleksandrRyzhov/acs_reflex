import { Alert, ColorSwatch, Divider, Group, Progress, SimpleGrid, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type StorageFilesOverview, type StorageOverview, type StorageSettingsValues } from '@reflex/shared';
import { SectionCard } from '../../common/SectionCard';
import { IconAlertTriangle, IconSdCard } from '../../icons';
import { useFeatures } from '../../../hooks/useFeature';
import { ForecastBlock } from './ForecastBlock';
import { visibleFileStores } from './storage-form';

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

/** `bytes: null` — ещё не известно: файлы считаются отдельным запросом (шаг 244). */
type Part = { key: PartKey; bytes: number | null; color: string };

function swatchColor(color: string): string {
  return color.startsWith('var(') ? color : `var(--mantine-color-${color}-filled)`;
}

/**
 * Чем занята карта памяти (шаг 238, ADR-0047, п. 20): журнал, архив, три
 * хранилища файлов, остальное (ОС, база без журнала, логи) и свободное место.
 * Журнал, архив и свободное известны сразу; пока считаются файлы (шаг 244) —
 * на месте их размеров, полосы и прогноза скелетоны. Обход не удался — «—».
 */
export function DiskUsageCard({
  overview,
  files,
  filesFailed,
  settings,
  draft,
}: {
  overview: StorageOverview;
  /** Файлы и рост — `GET /storage/files`; `undefined` — ещё считаются или не удалось. */
  files: StorageFilesOverview | undefined;
  filesFailed: boolean;
  /** Сроки для прогноза: введённые в форме (шаг 243). */
  settings: StorageSettingsValues;
  draft: boolean;
}) {
  const { disk, database } = overview;
  const features = useFeatures();
  // Хранилища — в порядке STORAGE_FILE_STORES; снимков звонящих при выключенной домофонии нет (ADR-0052):
  // их байты, если остались на карте, — в «Остальном».
  const known: Part[] = [
    { key: 'events', bytes: database.events.bytes, color: PART_COLORS.events },
    { key: 'archive', bytes: database.archive?.bytes ?? 0, color: PART_COLORS.archive },
    ...visibleFileStores(features).map((store) => ({
      key: store,
      bytes: files?.files[store].bytes ?? null,
      color: PART_COLORS[store],
    })),
  ];

  if (disk === null) {
    return (
      <SectionCard title={T.diskTitle} icon={<IconSdCard size={16} />}>
        <Text size="sm" c="dimmed">
          {T.diskUnavailable}
        </Text>
        <Legend parts={known} total={null} failed={filesFailed} />
      </SectionCard>
    );
  }

  const used = Math.max(0, disk.totalBytes - disk.freeBytes);
  // «Остальное» — занято минус известные части: без файлов его не посчитать.
  const knownBytes = files === undefined ? null : known.reduce((sum, part) => sum + (part.bytes ?? 0), 0);
  const parts: Part[] = [
    ...known,
    { key: 'other', bytes: knownBytes === null ? null : Math.max(0, used - knownBytes), color: PART_COLORS.other },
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
        {files === undefined ? (
          // Без файлов доли частей неизвестны: полоса — скелетом той же высоты.
          <Skeleton height={18} radius="xl" animate={!filesFailed} />
        ) : (
          <Progress.Root size={18} bg={FREE_COLOR} aria-label={T.diskUsed(used, total)}>
            {parts
              .filter((part): part is Part & { bytes: number } => part.key !== 'free' && part.bytes !== null && part.bytes > 0)
              .map((part) => (
                <Tooltip key={part.key} label={T.partSize(T.parts[part.key], part.bytes)}>
                  <Progress.Section value={total > 0 ? (part.bytes / total) * 100 : 0} color={part.color} />
                </Tooltip>
              ))}
          </Progress.Root>
        )}

        {disk.freeBytes < LOW_SPACE_BYTES && (
          <Alert color="orange" variant="light" icon={<IconAlertTriangle size={18} />}>
            {T.lowSpace}
          </Alert>
        )}

        <Legend parts={parts} total={total} failed={filesFailed} />

        <Divider />
        {files !== undefined ? (
          <ForecastBlock files={files} freeBytes={disk.freeBytes} settings={settings} draft={draft} />
        ) : filesFailed ? (
          <Text size="sm" c="dimmed">
            {T.forecastUnavailable}
          </Text>
        ) : (
          <ForecastSkeleton />
        )}
      </Stack>
    </SectionCard>
  );
}

/** Прогноз ещё считается: заголовок, главная строка и строки роста — примерно той же высоты, что готовый блок. */
function ForecastSkeleton() {
  return (
    <Stack gap={10} aria-busy>
      <Skeleton height={10} width={180} radius="sm" />
      <Skeleton height={20} width="70%" radius="sm" />
      <Skeleton height={12} width="95%" radius="sm" />
      <Skeleton height={12} width="85%" radius="sm" />
      <Skeleton height={12} width="90%" radius="sm" />
    </Stack>
  );
}

/**
 * Легенда: часть, размер и доля от объёма карты (`total: null` — объём неизвестен).
 * Размер ещё не известен — скелет; обход не удался (`failed`) — «—».
 */
function Legend({ parts, total, failed }: { parts: readonly Part[]; total: number | null; failed: boolean }) {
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
          {part.bytes === null ? (
            failed ? (
              <Text size="sm" c="dimmed">
                {UI_MESSAGES.common.emptyValue}
              </Text>
            ) : (
              <Skeleton height={12} width={84} radius="sm" />
            )
          ) : (
            <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
              {T.legendValue(part.bytes, total !== null && total > 0 ? part.bytes / total : null)}
            </Text>
          )}
        </Group>
      ))}
    </SimpleGrid>
  );
}
