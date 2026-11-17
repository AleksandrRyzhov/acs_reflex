import { Avatar, Menu, Text, UnstyledButton, Group } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { UI_MESSAGES } from '@reflex/shared';
import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authApi } from '../../api/auth';
import { csrfStorage } from '../../api/csrf';
import { CURRENT_USER_KEY } from '../../hooks/useCurrentUser';
import { notify } from '../../lib/notify';
import { IconDeviceLaptop, IconKey, IconLogout, IconSelector } from '../icons';
import { FeatureGate } from '../FeatureGate';
import { CallMenuItems } from '../intercom/CallMenuItems';
import { ChangeOwnPasswordModal } from '../users/ChangeOwnPasswordModal';

export interface UserMenuProps {
  displayName: string;
  login: string;
  /**
   * Где стоит кнопка: `navbar` — низ бокового меню на компьютере, во всю ширину
   * с именем и логином; `header` — шапка на телефоне, только аватар.
   */
  placement: 'navbar' | 'header';
}

/** Меню текущего пользователя: звонки домофона (адресатам, шаг 179), сессии, смена своего пароля и выход. */
export function UserMenu({ displayName, login, placement }: UserMenuProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [passwordOpened, { open: openPassword, close: closePassword }] = useDisclosure();
  const inNavbar = placement === 'navbar';

  const logout = useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: async () => {
      csrfStorage.clear();
      // resetQueries, а не invalidateQueries — см. комментарий в LoginForm:
      // иначе права вышедшего пользователя ненадолго остаются в кэше.
      await queryClient.resetQueries({ queryKey: CURRENT_USER_KEY });
      notify.info(UI_MESSAGES.header.loggedOut);
    },
  });

  return (
    <>
      <ChangeOwnPasswordModal opened={passwordOpened} onClose={closePassword} />
      {/* В боковом меню — во всю его ширину (260 − поля), а не по кнопке: рядом с ней ещё значки, и пункты переносились. */}
      <Menu position={inNavbar ? 'top-start' : 'bottom-end'} width={inNavbar ? 236 : 240}>
        <Menu.Target>
          <UnstyledButton className="rx-user-button" data-placement={placement} aria-label={UI_MESSAGES.header.userMenu}>
            <Avatar name={displayName} color="initials" size={inNavbar ? 30 : 32} radius="xl" />
            {inNavbar && (
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={600} lh={1.25} truncate>
                  {displayName}
                </Text>
                <Text size="xs" c="dimmed" lh={1.25} truncate>
                  {login}
                </Text>
              </div>
            )}
            <IconSelector size={14} style={{ color: 'var(--rx-text-subtle)', flex: 'none' }} />
          </UnstyledButton>
        </Menu.Target>

        <Menu.Dropdown>
          {/* В шапке телефона имени на кнопке нет — оно в начале меню; в боковом меню оно уже на кнопке. */}
          {!inNavbar && (
            <>
              <Group gap="sm" px="sm" py={8} wrap="nowrap">
                <Avatar name={displayName} color="initials" size={36} radius="xl" />
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} truncate>
                    {displayName}
                  </Text>
                  <Text size="xs" c="dimmed" truncate>
                    {login}
                  </Text>
                </div>
              </Group>
              <Menu.Divider />
            </>
          )}
          {/* Домофония выключена (ADR-0052) — пунктов нет и запроса моих номеров тоже. */}
          <FeatureGate feature="intercom">
            <CallMenuItems />
          </FeatureGate>
          <Menu.Item leftSection={<IconDeviceLaptop size={16} />} onClick={() => void navigate({ to: '/sessions' })}>
            {UI_MESSAGES.header.mySessions}
          </Menu.Item>
          <Menu.Item leftSection={<IconKey size={16} />} onClick={openPassword}>
            {UI_MESSAGES.header.changeOwnPassword}
          </Menu.Item>
          <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={() => logout.mutate()}>
            {UI_MESSAGES.header.logout}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </>
  );
}
