import { Group, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type SystemInfo } from '@reflex/shared';
import { formatDateTime } from '../../lib/format';
import { SectionCard } from '../common/SectionCard';
import { IconClock } from '../icons';

const T = UI_MESSAGES.system;

/**
 * Время и пояс сервера. Расхождение с браузером показывает ClockSkewBanner,
 * доверие к часам и терминалы — ServerClockBanner (devices.view): здесь — факты.
 */
export function ServerTimeCard({ info }: { info: SystemInfo }) {
  return (
    <SectionCard title={T.clockTitle} icon={<IconClock size={16} />}>
      <Stack gap={6}>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" c="dimmed">
            {T.serverTime}:
          </Text>
          <Text size="sm">{formatDateTime(info.serverTime)}</Text>
        </Group>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" c="dimmed">
            {T.timeZone}:
          </Text>
          <Text size="sm">{T.timeZoneValue(info.timeZone, info.utcOffsetMinutes)}</Text>
        </Group>
        <Text size="xs" c="dimmed">
          {T.timeZoneHint}
        </Text>
      </Stack>
    </SectionCard>
  );
}
