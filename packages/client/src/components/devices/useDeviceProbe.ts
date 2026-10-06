import type { DeviceProbeResult } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { devicesApi } from '../../api/devices';
import { queryKeys } from '../../lib/query-keys';

export interface ProbeVariables {
  deviceId: string;
  trustedFingerprint?: string;
}

/**
 * Проверка связи — мутация, а не запрос: она идёт к терминалу с паролем
 * (каждый отказ приближает блокировку IP) и может закрепить сертификат,
 * поэтому запускается только действием оператора, без автоповторов.
 */
export function useDeviceProbe(options: { onConnected?: (result: DeviceProbeResult) => void } = {}) {
  const queryClient = useQueryClient();

  return useMutation<DeviceProbeResult, Error, ProbeVariables>({
    mutationFn: ({ deviceId, trustedFingerprint }) =>
      devicesApi.probe(deviceId, trustedFingerprint ? { trustedFingerprint } : {}),
    onSuccess: (result) => {
      // Модель и серийный номер сервер записывает без события в журнале —
      // свой список обновляем сами; закрепление сертификата придёт и по SSE.
      queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      // На уровне хука, а не вызова: срабатывает и после «Доверять и проверить» в панели.
      if (result.outcome === 'connected') options.onConnected?.(result);
    },
    // Ошибка показывается в самой панели проверки, а не всплывающим уведомлением.
    onError: () => undefined,
  });
}
