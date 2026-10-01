import { Alert, Anchor, Badge, Indicator, Stack, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type PhotoTerminalCheck, type PhotoTerminalVerdict } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { usePermission } from '../../../hooks/usePermission';
import { formatDateTime } from '../../../lib/format';
import { IconAlertTriangle, IconCheck, IconClock } from '../../icons';

const T = UI_MESSAGES.photoCheck;

/**
 * Цвета — смысловые (docs/ui/DESIGN.md, «Цвета статусов»): «подходит» — в
 * норме, «не подходит» — нужен оператор, «не проверено» — серый: может так и
 * остаться, если у группы сотрудника нет терминалов, и тревогой это не является.
 */
const VERDICT_COLORS: Record<PhotoTerminalVerdict, string> = {
  unchecked: 'gray',
  accepted: 'green',
  rejected: 'red',
};

const VERDICT_ICONS: Record<PhotoTerminalVerdict, (size: number) => ReactNode> = {
  unchecked: (size) => <IconClock size={size} />,
  accepted: (size) => <IconCheck size={size} stroke={2.25} />,
  rejected: (size) => <IconAlertTriangle size={size} />,
};

/**
 * Бейдж «Подходит / Не подходит / Не проверено» — всегда с текстом, не только
 * цветом. `label` — своя подпись (в шапке карточки — «Фото не подходит»).
 */
export function PhotoVerdictBadge({ verdict, label }: { verdict: PhotoTerminalVerdict; label?: string }) {
  return (
    <Badge color={VERDICT_COLORS[verdict]} leftSection={VERDICT_ICONS[verdict](12)}>
      {label ?? T.badge[verdict]}
    </Badge>
  );
}

/**
 * Значок в углу фото (шапка карточки, аватар в списке). Не проверенное фото
 * значка не получает: у сотрудника без терминалов это обычное состояние, и
 * значок на каждом аватаре был бы шумом. Смысл — в подсказке и `aria-label`.
 */
export function PhotoVerdictCorner({
  verdict,
  size = 22,
  children,
}: {
  verdict: PhotoTerminalVerdict | null;
  size?: number;
  children: ReactNode;
}) {
  if (verdict === null || verdict === 'unchecked') return <>{children}</>;
  const hint = T.headerHint[verdict];
  return (
    <Tooltip label={hint} multiline maw={260} withArrow>
      <Indicator
        inline
        withBorder
        position="bottom-end"
        offset={size / 4}
        size={size}
        color={VERDICT_COLORS[verdict]}
        label={VERDICT_ICONS[verdict](Math.round(size * 0.6))}
        aria-label={hint}
      >
        {children}
      </Indicator>
    </Tooltip>
  );
}

/**
 * Что сказал терминал о фото — под фото в блоке «Фото». Отказ — заметной
 * плашкой: почему, что сделать, и что фото при этом не удалено.
 */
export function PhotoVerdictDetails({ check }: { check: PhotoTerminalCheck }) {
  const canViewDevices = usePermission('devices.view');

  if (check.verdict === 'unchecked') {
    return (
      <Text size="xs" c="dimmed">
        {T.uncheckedHint}
      </Text>
    );
  }

  if (check.verdict === 'accepted') {
    return (
      <Text size="xs" c="dimmed">
        {T.acceptedHint(formatDateTime(check.checkedAt))}
      </Text>
    );
  }

  // Ссылка на устройство — под его правом и пока оно есть (удалённое — только имя из снимка).
  const device =
    canViewDevices && check.deviceId !== null ? (
      <Anchor
        size="sm"
        renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: check.deviceId! }} />}
      >
        {check.deviceName}
      </Anchor>
    ) : (
      <Text span size="sm" fw={500}>
        {check.deviceName}
      </Text>
    );

  return (
    <Alert color="red" icon={<IconAlertTriangle size={18} />} title={T.rejectedTitle}>
      <Stack gap={6}>
        <Text size="sm">
          {T.rejectedByPrefix}
          {device}
          {T.rejectedBySuffix(formatDateTime(check.checkedAt), T.reasons[check.reason])}
        </Text>
        <Text size="sm" fw={500}>
          {T.advice[check.reason]}
        </Text>
        <Text size="xs" c="dimmed">
          {T.rejectedKept}
        </Text>
        {check.code !== null && (
          <Text size="xs" c="dimmed" ff="monospace">
            {T.terminalCode(check.code)}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
