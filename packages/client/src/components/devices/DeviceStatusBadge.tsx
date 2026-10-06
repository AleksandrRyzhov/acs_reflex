import { Badge, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type DeviceConnectionState, type DeviceStatus } from '@reflex/shared';

/**
 * Цвет — по тому, нужен ли оператор: красный — связь остановлена и сама не
 * вернётся (пароль, подмена, неподходящий терминал), оранжевый — нет связи,
 * но сервер пробует сам, серый — связь не держим намеренно.
 */
export const STATE_COLORS: Record<DeviceConnectionState, string> = {
  online: 'green',
  connecting: 'blue',
  offline: 'orange',
  authFailed: 'red',
  identityMismatch: 'red',
  unsupported: 'red',
  unconfigured: 'gray',
  disabled: 'gray',
};

/** Состояние связи (шаг 96); причина — во всплывающей подсказке, текстом с сервера. */
export function DeviceStatusBadge({ status }: { status: DeviceStatus }) {
  const badge = (
    // max-content: метка Badge обрезается многоточием, и таблица сжала бы столбец до «Другой те…».
    <Badge variant="light" color={STATE_COLORS[status.state]} miw="max-content">
      {UI_MESSAGES.devices.states[status.state]}
    </Badge>
  );
  if (status.error === null) return badge;
  return (
    <Tooltip label={status.error.message} multiline maw={360} withArrow>
      {badge}
    </Tooltip>
  );
}
