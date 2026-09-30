import { UI_MESSAGES, type AccessEventEntry } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { accessEventsApi } from '../../api/access-events';
import { usePermission } from '../../hooks/usePermission';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';

/** Первичный ключ `access_events` — одна тревога, сколько бы раз её ни перечитали. */
function alarmKey(entry: AccessEventEntry): string {
  return `${entry.deviceId}:${entry.serialNo}:${entry.occurredAt}`;
}

/**
 * Нотификация о тревоге двери — взлом, дверь не закрыта (шаг 105).
 * Монтируется в корневом макете под `accessEvents.view`, ничего не рисует.
 *
 * SSE данные не несёт (только invalidateQueries, CLAUDE.md): сигнал
 * accessEvents.doorAlarm перечитывает список свежих тревог с сервера, а
 * нотификация показывается для тех, которых в прошлом ответе не было. После
 * обрыва потока ключ перечитывается сам (TRANSIENT_INVALIDATION_KEYS) —
 * тревога, пришедшая без связи, не теряется, пока она «свежая» (10 минут
 * по времени приёма, AccessEventsService.getDoorAlarms).
 *
 * Первый ответ только запоминается, без нотификаций: иначе каждая
 * перезагрузка страницы и каждая новая вкладка заново показывали бы тревоги
 * последних десяти минут, уже закрытые оператором. Тревога, случившаяся до
 * входа, — в журнале проходов.
 */
export function DoorAlarmNotifier() {
  const canViewDevices = usePermission('devices.view');
  const alarms = useQuery({
    queryKey: queryKeys.accessEvents.doorAlarms,
    queryFn: accessEventsApi.doorAlarms,
    // После повторного входа в той же вкладке — свежий ответ, а не кэш
    // прошлой сессии: иначе тревоги между выходом и входом стали бы «уже виденными».
    refetchOnMount: 'always',
  });
  const seen = useRef<ReadonlySet<string> | null>(null);

  useEffect(() => {
    if (!alarms.data) return;
    const previous = seen.current;
    // Только ключи текущего ответа: тревога, выпавшая из окна, в него не
    // вернётся (окно — по времени приёма), и набор не растёт неделями.
    seen.current = new Set(alarms.data.map(alarmKey));
    if (previous === null) return;

    // Старые первыми: Mantine кладёт новую нотификацию сверху, и самая свежая тревога окажется наверху.
    for (const entry of [...alarms.data].reverse()) {
      if (previous.has(alarmKey(entry))) continue;
      notify.alarm({
        id: alarmKey(entry),
        title: entry.title,
        message: UI_MESSAGES.doorAlarm.details(entry.deviceName, formatDateTime(entry.occurredAt)),
        // Страница устройства — под devices.view: без права ссылка вела бы на «Недостаточно прав».
        link: canViewDevices ? { kind: 'device', id: entry.deviceId } : null,
      });
    }
  }, [alarms.data, canViewDevices]);

  return null;
}
