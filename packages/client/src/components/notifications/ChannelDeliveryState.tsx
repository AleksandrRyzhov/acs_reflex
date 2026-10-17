import { Alert, Button, Divider, Stack, Text } from '@mantine/core';
import { UI_MESSAGES, type DeliveryChannel } from '@reflex/shared';
import { formatShortTime } from '../../lib/format';
import { PermissionGate } from '../PermissionGate';
import { IconAlertTriangle } from '../icons';
import { channelReason, useDeliveryChannel, useRetryChannel } from './delivery-channels';

const T = UI_MESSAGES.notifications.delivery;

/**
 * Блок «Доставка» под формой вкладок «Бот» и «Почта» (шаг 191): пуста ли очередь,
 * сколько уходит, а без связи — с какого времени, почему, когда следующая
 * попытка и «Отправить сейчас». Канал выключен — блока нет.
 */
export function ChannelDeliveryState({ channel }: { channel: DeliveryChannel }) {
  const state = useDeliveryChannel(channel);
  const retry = useRetryChannel();
  if (!state || state.state === 'off') return null;

  const time = (iso: string | null) => (iso ? formatShortTime(iso) : null);

  return (
    <>
      <Divider label={T.title} labelPosition="left" />
      {state.state === 'ok' &&
        (state.queued === 0 ? (
          <Text size="sm" c="dimmed">
            {T.queueEmpty}
          </Text>
        ) : (
          <Text size="sm">{T.queuedSince(state.queued, time(state.oldestQueuedAt))}</Text>
        ))}
      {state.state === 'paused' && (
        <Alert color="red" icon={<IconAlertTriangle size={18} />} title={T.pausedSince(time(state.since))}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{channelReason(channel, state.lastErrorCode)}</Text>
            <Text size="sm">
              {T.inQueue(state.queued)}
              {state.nextAttemptAt && ` · ${T.nextAttempt(formatShortTime(state.nextAttemptAt))}`}
            </Text>
            <PermissionGate permission="notifications.manage">
              <Button variant="default" size="xs" loading={retry.isPending} onClick={() => retry.mutate(channel)}>
                {T.retryNow}
              </Button>
            </PermissionGate>
            <Text size="xs" c="dimmed">
              {T.keepsTrying}
            </Text>
          </Stack>
        </Alert>
      )}
    </>
  );
}
