import { Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type NotificationChannel } from '@reflex/shared';
import { IconMail, IconTelegram } from '../icons';

/** Канал получателя иконкой с подписью для чтения с экрана (шаг 171): Telegram или конверт. */
export function ChannelIcon({ channel, size = 16 }: { channel: NotificationChannel; size?: number }) {
  const label =
    channel === 'email' ? UI_MESSAGES.notifications.recipients.channelEmail : UI_MESSAGES.notifications.recipients.channelTelegram;
  return (
    <Tooltip label={label}>
      <Text component="span" role="img" aria-label={label} c="dimmed" display="inline-flex">
        {channel === 'email' ? <IconMail size={size} /> : <IconTelegram size={size} />}
      </Text>
    </Tooltip>
  );
}
