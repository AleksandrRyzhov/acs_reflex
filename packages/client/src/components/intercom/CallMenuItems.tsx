import { Menu } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { intercomApi } from '../../api/intercom';
import { isCallRingEnabled, playCallRingOnce, setCallRingEnabled } from '../../lib/call-ring';
import { queryKeys } from '../../lib/query-keys';
import { IconBell, IconBellOff, IconCheck } from '../icons';

const T = UI_MESSAGES.intercom.calls;

/**
 * Пункты меню пользователя о звонках домофона (шаг 179): звук вызова и
 * уведомления браузера, пока вкладка свёрнута. Только у адресатов хотя бы
 * одного номера — остальным звонить некому.
 */
export function CallMenuItems() {
  const numbers = useQuery({ queryKey: queryKeys.intercom.myNumbers, queryFn: intercomApi.myNumbers });
  const [ring, setRing] = useState(isCallRingEnabled);
  const [permission, setPermission] = useState(notificationPermission);

  if (!numbers.data || numbers.data.length === 0) return null;

  const toggleRing = () => {
    const next = !ring;
    setCallRingEnabled(next);
    setRing(next);
    // Включили — сразу слышно, как звучит; заодно браузер получает жест и не глушит звонок.
    if (next) playCallRingOnce();
  };

  const askPermission = () => {
    void Notification.requestPermission().then(setPermission, () => setPermission(notificationPermission()));
  };

  return (
    <>
      <Menu.Item
        closeMenuOnClick={false}
        leftSection={ring ? <IconBell size={16} /> : <IconBellOff size={16} />}
        onClick={toggleRing}
        aria-pressed={ring}
      >
        {ring ? T.ringSoundOn : T.ringSoundOff}
      </Menu.Item>
      {permission === 'default' && (
        <Menu.Item leftSection={<IconBell size={16} />} onClick={askPermission}>
          {T.notificationsEnable}
        </Menu.Item>
      )}
      {permission === 'granted' && (
        <Menu.Item leftSection={<IconCheck size={16} />} disabled>
          {T.notificationsOn}
        </Menu.Item>
      )}
      {permission === 'denied' && (
        <Menu.Item leftSection={<IconBellOff size={16} />} disabled>
          {T.notificationsDenied}
        </Menu.Item>
      )}
      <Menu.Divider />
    </>
  );
}

/** `null` — браузер не умеет уведомления (или страница не по HTTPS): пункта нет. */
function notificationPermission(): NotificationPermission | null {
  return typeof Notification === 'undefined' ? null : Notification.permission;
}
