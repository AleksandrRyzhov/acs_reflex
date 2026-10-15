import { useEffect, useState } from 'react';

/**
 * Текущее время, обновляемое раз в `intervalMs` — для обратного отсчёта
 * (срок ссылки подключения Telegram, шаг 161). Таймер живёт, пока смонтирован
 * компонент.
 */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
