import { VisuallyHidden } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { intercomApi } from '../../api/intercom';
import { startCallRing } from '../../lib/call-ring';
import { isCardVisible, markTaken, nextExpiry, pruneDock, reconcileDock, type DockEntry, type DockState } from '../../lib/intercom/call-dock';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { IncomingCallCard } from './IncomingCallCard';
import type { IntercomCallSession } from './IntercomCallPanel';
import { IntercomModal } from './IntercomModal';

const T = UI_MESSAGES.intercom.calls;

/**
 * Звонок домофона у адресата поверх любого экрана (шаг 179, ADR-0042, п. 4).
 * Монтируется в каркасе у всех вошедших: адресатом может быть любой, право не
 * нужно. Данные — `GET /intercom/calls/mine`; адресный кадр `intercom.callForMe`
 * их перечитывает (`SSE_INVALIDATION_MAP`), опроса нет. Поток SSE один на
 * браузер (шаг 199) — кадр расходится по вкладкам, звонок виден в каждой.
 *
 * Карточки — справа внизу стопкой (на узком экране — во всю ширину снизу);
 * «Ответить» открывает `IntercomModal` с идущим разговором. Звонит одна вкладка
 * (`call-ring.ts`); свёрнутая вкладка показывает уведомление браузера, если
 * его разрешили в меню пользователя. Вызовов нет — ничего не рисуется.
 */
export function IncomingCallDock({ meId }: { meId: string }) {
  const calls = useQuery({ queryKey: queryKeys.intercom.calls, queryFn: intercomApi.myCalls });
  const [dock, setDock] = useState<DockState>(() => new Map());
  const [clock, setClock] = useState(() => Date.now());
  const declined = useRef(new Set<string>());
  const [answering, setAnswering] = useState<string | null>(null);
  const [active, setActive] = useState<IntercomCallSession | null>(null);
  const [handedOff, setHandedOff] = useState(false);
  const [focus, setFocus] = useState<{ callId: string; seq: number } | null>(null);
  const endedByMe = useRef<string | null>(null);
  const hidden = usePageHidden();

  useEffect(() => {
    if (!calls.data) return;
    const now = Date.now();
    setClock(now);
    setDock((previous) => reconcileDock(previous, calls.data, meId, declined.current, now));
  }, [calls.data, meId]);

  // Один таймер на ближайшее «погаснуть»: «Ответил(а)» через 3 с, «Пропущенный» через 5 с.
  useEffect(() => {
    const at = nextExpiry(dock, clock);
    if (at === null) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      setClock(now);
      setDock((previous) => pruneDock(previous, now));
    }, at - clock);
    return () => clearTimeout(timer);
  }, [dock, clock]);

  // Разговор кончился на сервере (посетитель положил трубку, связь, предел) — окно закрывается.
  const activeEntry = active ? dock.get(active.callId) : undefined;
  const activeAlive = activeEntry?.kind === 'ringing' || activeEntry?.kind === 'mine';
  useEffect(() => {
    if (!active || activeAlive) return;
    setActive(null);
    if (endedByMe.current !== active.callId) notify.info(T.ended);
  }, [active, activeAlive]);

  // Карточка отвеченного мной вызова живёт под окном, пока поток окна не пошёл (`IncomingCallCard`, `connecting`).
  const cards = useMemo(
    () =>
      [...dock.values()].filter(
        (entry) => isCardVisible(entry, clock) || (active?.callId === entry.view.callId && !handedOff),
      ),
    [dock, clock, active, handedOff],
  );
  const ringing = cards.filter((entry) => entry.kind === 'ringing' && entry.view.callId !== active?.callId);

  // Звонок звучит, пока что-то звонит и я не разговариваю: в разговоре он попал бы в микрофон.
  const shouldRing = ringing.length > 0 && active === null;
  useEffect(() => (shouldRing ? startCallRing() : undefined), [shouldRing]);

  useBrowserNotifications(ringing, hidden, (callId) => setFocus((previous) => ({ callId, seq: (previous?.seq ?? 0) + 1 })));

  const answer = useCallback(async (entry: DockEntry) => {
    const { callId } = entry.view;
    setAnswering(callId);
    try {
      const { talkId } = await intercomApi.answer(callId);
      setHandedOff(false);
      setActive({ callId, talkId, view: entry.view });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'intercom.callAlreadyAnswered') {
        const name = typeof error.response.params?.name === 'string' ? error.response.params.name : '';
        const now = Date.now();
        setClock(now);
        setDock((previous) => markTaken(previous, callId, name, now));
      } else {
        notify.error(error);
      }
    } finally {
      setAnswering(null);
    }
  }, []);

  const decline = useCallback((entry: DockEntry) => {
    const { callId } = entry.view;
    declined.current.add(callId);
    setDock((previous) => {
      const next = new Map(previous);
      next.delete(callId);
      return next;
    });
    // Вызова уже нет (404) — отклонять нечего.
    void intercomApi.decline(callId).catch(() => undefined);
  }, []);

  const [ending, setEnding] = useState(false);
  const hangUp = useCallback(async () => {
    if (!active || ending) return;
    setEnding(true);
    endedByMe.current = active.callId;
    try {
      // Трубку кладём до закрытия окна: иначе первым до сервера дошло бы «закрыто видео».
      await intercomApi.hangUp(active.callId);
    } catch {
      await intercomApi.stopTalk(active.talkId).catch(() => undefined);
    } finally {
      setEnding(false);
      setActive(null);
    }
  }, [active, ending]);

  const onMediaLive = useCallback(() => setHandedOff(true), []);

  const announce = ringing.at(-1);

  return (
    <>
      <VisuallyHidden aria-live="assertive">
        {announce ? T.announce(announce.view.number.number, announce.view.device.name) : ''}
      </VisuallyHidden>
      {cards.length > 0 && (
        <div className="rx-call-dock">
          {cards.map((entry) => (
            <IncomingCallCard
              key={entry.view.callId}
              entry={entry}
              connecting={active?.callId === entry.view.callId}
              answering={answering === entry.view.callId}
              focusRequest={focus?.callId === entry.view.callId ? focus.seq : 0}
              onAnswer={() => void answer(entry)}
              onDecline={() => decline(entry)}
            />
          ))}
        </div>
      )}
      {active && (
        <IntercomModal
          device={active.view.device}
          opened
          onClose={() => void hangUp()}
          call={active}
          onMediaLive={onMediaLive}
        />
      )}
    </>
  );
}

function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden');
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return hidden;
}

/**
 * Уведомление браузера о звонке, пока вкладка скрыта (разрешение — в меню
 * пользователя). `tag` — id вызова: несколько скрытых вкладок дают одно
 * уведомление. Щелчок — фокус вкладки и карточки. Звонок кончился — уведомление
 * закрывается.
 */
function useBrowserNotifications(ringing: readonly DockEntry[], hidden: boolean, onOpen: (callId: string) => void): void {
  const shown = useRef(new Map<string, Notification>());
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const key = ringing.map((entry) => entry.view.callId).join(',');

  useEffect(() => {
    const live = new Set(ringing.map((entry) => entry.view.callId));
    for (const [callId, notification] of shown.current) {
      if (live.has(callId)) continue;
      notification.close();
      shown.current.delete(callId);
    }
    if (!hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const entry of ringing) {
      const { callId } = entry.view;
      if (shown.current.has(callId)) continue;
      try {
        const notification = new Notification(T.notificationTitle(entry.view.number.number, entry.view.device.name), {
          body: entry.view.number.name,
          tag: callId,
          requireInteraction: true,
        });
        notification.onclick = () => {
          window.focus();
          notification.close();
          onOpenRef.current(callId);
        };
        shown.current.set(callId, notification);
      } catch {
        // Браузер не умеет уведомления со страницы (Chrome на Android требует service worker) — остаётся звук.
      }
    }
    // `ringing` — новый массив на каждую отрисовку; меняется по существу только `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hidden]);

  useEffect(() => {
    const notifications = shown.current;
    return () => {
      for (const notification of notifications.values()) notification.close();
      notifications.clear();
    };
  }, []);
}
