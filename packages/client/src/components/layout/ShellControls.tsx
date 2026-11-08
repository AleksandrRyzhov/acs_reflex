import { Group, Stack } from '@mantine/core';
import type { Permission } from '@reflex/shared';
import { PermissionGate } from '../PermissionGate';
import { AlarmSoundToggle } from './AlarmSoundToggle';
import { CallRingToggle } from './CallRingToggle';
import { ColorSchemeMenu } from './ColorSchemeMenu';
import { SseStatusIndicator } from './SseStatusIndicator';
import { UserMenu } from './UserMenu';

export interface ShellControlsProps {
  placement: 'navbar' | 'header';
  user: { displayName: string; login: string };
  /** Право, под которым на этой вкладке виден выключатель звука тревог; `null` — вкладка без тревог. */
  alarmPermission: Permission | null;
}

/**
 * Служебные элементы каркаса: связь с сервером обновлений, звук тревог, звук
 * вызова домофона (адресатам, шаг 179), оформление, меню пользователя.
 *
 * На компьютере — внизу бокового меню (`navbar`): отдельная шапка ради трёх
 * значков съедала 60 px высоты на каждом экране. На телефоне меню спрятано
 * за бургер, поэтому там они остаются в шапке (`header`).
 */
export function ShellControls({ placement, user, alarmPermission }: ShellControlsProps) {
  const alarm = alarmPermission && (
    <PermissionGate permission={alarmPermission}>
      <AlarmSoundToggle />
    </PermissionGate>
  );

  if (placement === 'header') {
    return (
      <Group gap="xs" wrap="nowrap">
        <SseStatusIndicator />
        {alarm}
        <CallRingToggle />
        <ColorSchemeMenu position="bottom-end" />
        <UserMenu placement="header" {...user} />
      </Group>
    );
  }

  return (
    <Stack gap="xs" className="rx-navbar-footer">
      <SseStatusIndicator wide />
      <Group gap={2} wrap="nowrap">
        <div style={{ flex: 1, minWidth: 0 }}>
          <UserMenu placement="navbar" {...user} />
        </div>
        {alarm}
        <CallRingToggle />
        <ColorSchemeMenu position="top-end" />
      </Group>
    </Stack>
  );
}
