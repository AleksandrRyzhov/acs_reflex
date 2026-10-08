import { Alert, Group, Text } from '@mantine/core';
import { UI_MESSAGES, type PlacementImpact, type PlacementImpactGroup } from '@reflex/shared';
import { queryOptions } from '@tanstack/react-query';
import { devicesApi } from '../../api/devices';
import { queryKeys } from '../../lib/query-keys';
import { IconAlertTriangle, IconCheck } from '../icons';

const T = UI_MESSAGES.territories;

/**
 * Предпросмотр последствий размещения (шаг 138): расчёт — только на сервере.
 * Ответ зависит лишь от зоны двери, поэтому в теле — одна зона, без второй
 * стороны и направлений: ключ и тело совпадают, а промежуточное состояние формы
 * (вторая сторона равна зоне) не даёт 400.
 */
export function placementPreviewQuery(deviceId: string, territoryId: number | null) {
  return queryOptions({
    queryKey: queryKeys.devices.placementPreview(deviceId, territoryId),
    queryFn: () =>
      devicesApi.placementPreview(deviceId, {
        territoryId,
        outerTerritoryId: null,
        terminalDirection: null,
        buttonDirection: null,
      }),
  });
}

/** Сколько сотрудников потеряют доступ — для текста подтверждения. */
export function lostPersonaCount(impact: PlacementImpact): number {
  return impact.losses.reduce((sum, group) => sum + group.personaCount, 0);
}

export interface PlacementImpactNoteProps {
  /** `undefined` — ещё считается. */
  impact: PlacementImpact | undefined;
  error: Error | null;
  /** Текст строки потерь: в окне размещения и в «Убрать из зоны» он разный. */
  lossesText?: (groups: readonly PlacementImpactGroup[]) => string;
}

/** Кого дверь начнёт пускать (зелёным) и перестанет (оранжевым предупреждением). */
export function PlacementImpactNote({ impact, error, lossesText = T.impactLosses }: PlacementImpactNoteProps) {
  if (error) {
    return (
      <Text size="sm" c="red">
        {error.message}
      </Text>
    );
  }
  if (!impact) {
    return (
      <Text size="sm" c="dimmed">
        {T.impactLoading}
      </Text>
    );
  }
  if (impact.gains.length === 0 && impact.losses.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {T.impactNone}
      </Text>
    );
  }
  return (
    <>
      {impact.gains.length > 0 && (
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <Text c="green" lh={0} mt={2}>
            <IconCheck size={16} />
          </Text>
          <Text size="sm">{T.impactGains(impact.gains)}</Text>
        </Group>
      )}
      {impact.losses.length > 0 && (
        <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />}>
          {lossesText(impact.losses)}
        </Alert>
      )}
    </>
  );
}
