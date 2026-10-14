import { UI_MESSAGES } from '@reflex/shared';
import { useEffect, useRef, useState } from 'react';

const T = UI_MESSAGES.presence;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Сколько держать подсветку новой строки: видно, кто только что вошёл. */
const FRESH_MS = 3_000;

const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * «Сейчас», которое тикает само (без запроса): «внутри 5 ч 12 мин»
 * пересчитывается раз в `intervalMs`.
 */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** «08:57 · 5 ч 12 мин»; не сегодня — с датой: «13.10 08:57 · 1 день 5 ч». */
export function formatSince(iso: string, now: number): string {
  const since = new Date(iso);
  const today = since.toDateString() === new Date(now).toDateString();
  const time = since.toLocaleString('ru-RU', today ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return T.sinceValue(time, (now - since.getTime()) / MINUTE_MS);
}

/** Дольше суток — по ответу сервера или уже по местным часам (между запросами). */
export function isOverDay(overDay: boolean, iso: string, now: number): boolean {
  return overDay || now - new Date(iso).getTime() > DAY_MS;
}

/**
 * Строки, появившиеся с прошлого ответа, — на `FRESH_MS`. `scope` — параметры
 * запроса: сменились фильтры — новые строки не «только что вошли», подсветки
 * нет; `null` — показаны старые данные (новые ещё грузятся), не сравнивать.
 */
export function useFreshKeys(keys: readonly string[] | undefined, scope: string | null): ReadonlySet<string> {
  const previous = useRef<{ scope: string; keys: ReadonlySet<string> } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [fresh, setFresh] = useState(NO_KEYS);

  useEffect(() => {
    if (!keys || scope === null) return;
    const before = previous.current;
    previous.current = { scope, keys: new Set(keys) };
    if (!before || before.scope !== scope) return;
    const added = keys.filter((key) => !before.keys.has(key));
    if (added.length === 0) return;
    // Таймер — не в очистке эффекта: следующий ответ без новых строк не должен оставить подсветку навсегда.
    clearTimeout(timer.current);
    setFresh(new Set(added));
    timer.current = setTimeout(() => setFresh(NO_KEYS), FRESH_MS);
  }, [keys, scope]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return fresh;
}
