import { Alert, Text } from '@mantine/core';
import { CLOCK_SKEW_WARNING_MS, UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '../../api/auth';
import { queryKeys } from '../../lib/query-keys';

/** Раз в 10 минут: часы уходят медленно, а скачок после NTP виден и так — при следующей проверке. */
const CHECK_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Часы сервера и браузера расходятся больше 5 минут (шаг 81, риск «нет RTC»:
 * у Pi нет часов с батарейкой). Кто из двух неправ, отсюда не видно — баннер
 * говорит о расхождении; подробнее о часах сервера — ServerClockBanner.
 *
 * Расхождение — от середины запроса: так задержка сети не добавляется к нему.
 */
export function ClockSkewBanner() {
  const skew = useQuery({
    queryKey: queryKeys.serverClockSkew,
    queryFn: async () => {
      const sentAt = Date.now();
      const { serverTime } = await authApi.clock();
      const receivedAt = Date.now();
      return Date.parse(serverTime) - (sentAt + receivedAt) / 2;
    },
    refetchInterval: CHECK_INTERVAL_MS,
    staleTime: CHECK_INTERVAL_MS,
  });

  if (skew.data === undefined || Math.abs(skew.data) <= CLOCK_SKEW_WARNING_MS) return null;

  const minutes = Math.round(Math.abs(skew.data) / 60_000);
  return (
    <Alert color="yellow" title={UI_MESSAGES.serverClock.skewTitle} mb="lg">
      <Text size="sm">{UI_MESSAGES.serverClock.skewText(minutes, skew.data > 0)}</Text>
    </Alert>
  );
}
