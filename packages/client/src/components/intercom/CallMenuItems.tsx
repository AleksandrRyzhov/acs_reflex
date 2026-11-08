import { Menu } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { intercomApi } from '../../api/intercom';
import { queryKeys } from '../../lib/query-keys';
import { IconBell, IconBellOff, IconCheck } from '../icons';

const T = UI_MESSAGES.intercom.calls;

/**
 * Пункт меню пользователя об уведомлениях браузера о звонках домофона, пока
 * вкладка свёрнута (шаг 179). Только у адресатов хотя бы одного номера —
 * остальным звонить некому. Звук вызова — свой значок рядом с колокольчиком
 * тревог (`CallRingToggle`). Браузер без уведомлений — пункта нет.
 */
export function CallMenuItems() {
  const numbers = useQuery({ queryKey: queryKeys.intercom.myNumbers, queryFn: intercomApi.myNumbers });
  const [permission, setPermission] = useState(notificationPermission);

  if (!numbers.data || numbers.data.length === 0 || permission === null) return null;

  const askPermission = () => {
    void Notification.requestPermission().then(setPermission, () => setPermission(notificationPermission()));
  };

  return (
    <>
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
