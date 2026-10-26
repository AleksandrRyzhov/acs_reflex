import { Badge, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useSseStatus } from '../../lib/sse/SseProvider';
import { IconWifiOff } from '../icons';

/**
 * Индикатор состояния потока событий (шаг 41).
 *
 * Постоянно видимая зелёная точка была бы шумом — оператору важно
 * заметить именно отклонение от нормы, поэтому в обычном режиме
 * (`open`, а также `connecting` до первого подключения) индикатор
 * не показывается вовсе.
 *
 * `wide` — в боковом меню: бейдж во всю ширину с текстом; в шапке телефона — только значок.
 */
export function SseStatusIndicator({ wide = false }: { wide?: boolean }) {
  const status = useSseStatus();

  if (status !== 'reconnecting') return null;

  return (
    <Tooltip label={UI_MESSAGES.sse.reconnecting} disabled={wide}>
      <Badge
        color="orange"
        variant="light"
        size="lg"
        fullWidth={wide}
        leftSection={<IconWifiOff size={14} />}
        classNames={wide ? { root: 'rx-badge-wrap', label: 'rx-badge-wrap-label' } : undefined}
      >
        {wide && (
          <Text span size="xs" fw={500}>
            {UI_MESSAGES.sse.reconnecting}
          </Text>
        )}
      </Badge>
    </Tooltip>
  );
}
