import { Alert, Stack, Text } from '@mantine/core';
import {
  UI_MESSAGES,
  confirmServerClockMessage,
  formatClockMoment,
  serverClockSuspectMessage,
  type ServerClockStatus,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { devicesApi } from '../../api/devices';
import { usePermission } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';

/**
 * Баннер часов сервера (шаг 97, stage2-devices.md, «Время»). Сервер выставляет
 * время терминалам только по доверенным часам; пока доверия нет — баннер с
 * кнопкой «время верное» (devices.manage). Отдельно — «похоже, неверно время
 * сервера», когда часы терминалов в среднем расходятся с ним больше чем на 2 мин.
 *
 * Для тех, кто видит устройства: без devices.view запрос получил бы 403.
 */
export function ServerClockBanner() {
  const allowed = usePermission('devices.view');
  if (!allowed) return null;
  return <ServerClockAlerts />;
}

function ServerClockAlerts() {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const clock = useQuery({ queryKey: queryKeys.devices.clock, queryFn: devicesApi.clock });

  const confirm = useMutation({
    mutationFn: devicesApi.confirmClock,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      notify.success(UI_MESSAGES.serverClock.confirmed);
      setConfirming(false);
    },
  });

  // Время в вопросе должно быть свежим: баннер мог провисеть открытым час.
  const openConfirm = () => {
    void clock.refetch();
    setConfirming(true);
  };

  const data = clock.data;
  if (!data || (data.trusted && !data.suspect)) return null;

  return (
    <Stack gap="sm" mb="md">
      {!data.trusted && (
        <Alert color="yellow" title={UI_MESSAGES.serverClock.untrustedTitle}>
          <Stack gap="sm" align="flex-start">
            <Text size="sm">
              {data.source === 'forced' ? UI_MESSAGES.serverClock.forcedText : UI_MESSAGES.serverClock.untrustedText}
            </Text>
            <Text size="sm">
              {UI_MESSAGES.serverClock.serverTime}: {serverTimeText(data)}
            </Text>
            {data.canConfirm && (
              <GatedButton permission="devices.manage" variant="light" color="yellow" onClick={openConfirm}>
                {UI_MESSAGES.serverClock.confirm}
              </GatedButton>
            )}
          </Stack>
        </Alert>
      )}

      {data.suspect && data.devicesMedianSkewMs !== null && (
        <Alert color="orange" title={UI_MESSAGES.serverClock.suspectTitle}>
          {serverClockSuspectMessage(data.devicesMedianSkewMs)}
        </Alert>
      )}

      <ConfirmModal
        opened={confirming}
        title={UI_MESSAGES.serverClock.confirmTitle}
        message={confirmServerClockMessage(serverTimeText(data))}
        confirmLabel={UI_MESSAGES.serverClock.confirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={confirm.isPending || clock.isFetching}
        onConfirm={() => confirm.mutate()}
        onClose={() => setConfirming(false)}
      />
    </Stack>
  );
}

/** Время по часам сервера и в его поясе — именно его получат терминалы. */
function serverTimeText(status: ServerClockStatus): string {
  return formatClockMoment(Date.parse(status.serverTime), status.utcOffsetMinutes);
}
