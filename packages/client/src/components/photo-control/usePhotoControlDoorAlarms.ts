import type { PhotoControlDoorAlarm } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { photoControlApi } from '../../api/photo-control';
import { playAlarmSound } from '../../lib/alarm-sound';
import { queryKeys } from '../../lib/query-keys';

/** Снятые оператором рамки — на вкладку браузера: перезагрузка страницы не возвращает снятое. */
const DISMISSED_KEY = 'rx-pc-dismissed-alarms';

/**
 * Пока рамка горит, список перечитывается раз в минуту: тревога уходит из
 * «свежих» через 10 минут по времени приёма сервером, а нового сигнала для
 * этого не будет. Без рамок — только по сигналу `photoControl.doorAlarm`.
 */
const EXPIRY_POLL_MS = 60_000;

function readDismissed(): Set<string> {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(keys: ReadonlySet<string>): void {
  try {
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...keys]));
  } catch {
    // Хранилище недоступно — снятое держится до перезагрузки страницы.
  }
}

/**
 * Свежие тревоги дверей для красной рамки окон (шаг 198, ADR-0036): самая
 * свежая не снятая тревога на устройство. Новая тревога — сигнал
 * (`playAlarmSound` сам проверяет выключатель); первый ответ только
 * запоминается, как в `DoorAlarmNotifier`: открытие экрана не звенит
 * тревогами прошлых минут — рамка их и так показывает.
 */
export function usePhotoControlDoorAlarms(): {
  byDevice: ReadonlyMap<string, PhotoControlDoorAlarm>;
  dismiss: (key: string) => void;
} {
  const [dismissed, setDismissed] = useState(readDismissed);
  const query = useQuery({
    queryKey: queryKeys.photoControl.doorAlarms,
    queryFn: photoControlApi.doorAlarms,
    refetchOnMount: 'always',
    refetchInterval: (current) => ((current.state.data?.length ?? 0) > 0 ? EXPIRY_POLL_MS : false),
  });

  const seen = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const previous = seen.current;
    seen.current = new Set(query.data.map((alarm) => alarm.key));
    if (previous !== null && query.data.some((alarm) => !previous.has(alarm.key))) playAlarmSound();
  }, [query.data]);

  const byDevice = useMemo(() => {
    const result = new Map<string, PhotoControlDoorAlarm>();
    // Ответ — новые первыми: первая не снятая на устройство и есть самая свежая.
    for (const alarm of query.data ?? []) {
      if (!dismissed.has(alarm.key) && !result.has(alarm.deviceId)) result.set(alarm.deviceId, alarm);
    }
    return result;
  }, [query.data, dismissed]);

  const dismiss = useCallback((key: string) => {
    setDismissed((current) => {
      const next = new Set(current).add(key);
      writeDismissed(next);
      return next;
    });
  }, []);

  return { byDevice, dismiss };
}
