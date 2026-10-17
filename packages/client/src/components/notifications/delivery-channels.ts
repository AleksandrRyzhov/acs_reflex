import { UI_MESSAGES, type DeliveryChannel, type DeliveryChannelState } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from '../../api/notifications';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.notifications.delivery;

/** Опрос состояния каналов: часто, пока есть что показывать «вживую», иначе — редко. */
const CHANNELS_BUSY_REFETCH_MS = 10_000;
const CHANNELS_IDLE_REFETCH_MS = 60_000;

/**
 * Состояние каналов доставки (шаги 188, 191). Очередь живёт в памяти сервера и
 * меняется на каждое сообщение — SSE не нужен, опрос: 10 с, если канал на паузе
 * или очередь не пуста, иначе 60 с.
 */
export function useDeliveryChannels() {
  return useQuery({
    queryKey: queryKeys.notifications.channels,
    queryFn: notificationsApi.channels,
    refetchInterval: (query) =>
      query.state.data?.some((item) => item.state === 'paused' || item.queued > 0)
        ? CHANNELS_BUSY_REFETCH_MS
        : CHANNELS_IDLE_REFETCH_MS,
  });
}

/** Состояние одного канала из общего запроса. */
export function useDeliveryChannel(channel: DeliveryChannel): DeliveryChannelState | undefined {
  return useDeliveryChannels().data?.find((item) => item.channel === channel);
}

/**
 * «Отправить сейчас»: проверка связи канала без ожидания паузы. Итог — уведомлением:
 * связь есть — сколько уходит; нет — причина; канал выключен (409) — текст сервера.
 */
export function useRetryChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (channel: DeliveryChannel) => notificationsApi.retryChannel(channel),
    onSuccess: (state) => {
      if (state.state === 'ok') notify.success(T.retryOk(state.queued));
      else notify.error(new Error(T.retryFailed(channelReason(state.channel, state.lastErrorCode))));
    },
    onError: (error) => notify.error(error),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.log });
    },
  });
}

/**
 * Причина паузы словами — те же, что у статуса бота и почты. Код в состоянии
 * канала — строкой, как в журнале (`'401'`, `'network'`); свои коды очереди — из журнала.
 */
export function channelReason(channel: DeliveryChannel, code: string | null): string {
  const numeric = code !== null && /^\d+$/.test(code) ? Number(code) : null;
  if (channel === 'telegram') {
    const reason = UI_MESSAGES.notifications.bot.errorReason;
    if (code === null || numeric !== null) return reason(numeric);
    if (code === 'network' || code === 'timeout') return reason(code);
    return UI_MESSAGES.notifications.log.reasons[code] ?? reason(null);
  }
  const reason = UI_MESSAGES.notifications.mail.errorReason;
  if (code === null || numeric !== null) return reason(numeric);
  if (code === 'network' || code === 'timeout' || code === 'certificate') return reason(code);
  return UI_MESSAGES.notifications.log.reasons[code] ?? reason(null);
}
