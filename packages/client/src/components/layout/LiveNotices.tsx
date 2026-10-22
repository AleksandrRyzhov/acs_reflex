import { UI_MESSAGES, type LiveSection } from '@reflex/shared';
import { useLocation } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useLiveSection } from '../../lib/live/current-section';
import { liveNoticeFor, liveNoticeLink, summarizeActors, type LiveNoticeItem } from '../../lib/live/live-notice';
import { notify } from '../../lib/notify';
import { useSseFrames } from '../../lib/sse/SseProvider';

const T = UI_MESSAGES.liveNotices;

/**
 * Окно пачки: массовая операция другого оператора (50 удалённых сотрудников)
 * — одно уведомление «50 изменений», а не стопка из пятидесяти.
 */
const LIVE_NOTICE_WINDOW_MS = 1_000;

const noticeId = (section: LiveSection) => `live-${section}`;

/**
 * Уведомления по вкладке (шаг 196, ADR-0036): оператор видит, что сейчас
 * создал, изменил или удалил другой оператор в разделе открытой вкладки.
 * Монтируется в корневом макете, ничего не рисует.
 *
 * Кадр — из общего потока (`useSseFrames`), без запросов: оператор и строка
 * журнала уже в кадре. Правило показа — `liveNoticeFor`. Ушёл с вкладки —
 * её уведомление закрывается: оно было о том, что на ней показано.
 */
export function LiveNotices({ meId }: { meId: string }) {
  const section = useLiveSection();
  const pathname = useLocation({ select: (location) => location.pathname });

  // Листенер кадров живёт всё время, а вкладка меняется — актуальное в ref.
  const current = useRef({ section, pathname, meId });
  useEffect(() => {
    current.current = { section, pathname, meId };
  });

  const buffer = useRef<{ items: LiveNoticeItem[]; timer: ReturnType<typeof setTimeout> | null }>({
    items: [],
    timer: null,
  });

  useEffect(() => {
    if (section === null) return;
    const pending = buffer.current;
    return () => {
      // Смена вкладки: накопленное и показанное — о прежней.
      if (pending.timer !== null) clearTimeout(pending.timer);
      pending.timer = null;
      pending.items = [];
      notify.hide(noticeId(section));
    };
  }, [section]);

  useSseFrames((type, data) => {
    const { section: open, meId: me } = current.current;
    const item = liveNoticeFor(type, data, open, me);
    if (item === null || open === null) return;

    const pending = buffer.current;
    pending.items.push(item);
    pending.timer ??= setTimeout(() => {
      const items = pending.items;
      pending.items = [];
      pending.timer = null;
      show(open, items, current.current.pathname);
    }, LIVE_NOTICE_WINDOW_MS);
  });

  return null;
}

function show(section: LiveSection, items: readonly LiveNoticeItem[], pathname: string): void {
  if (items.length === 0) return;
  const id = noticeId(section);

  if (items.length === 1) {
    const [item] = items as [LiveNoticeItem];
    // Заголовок — сама строка журнала («Создана должность Охранник»): заголовок
    // события («Создание должности») её только повторял бы.
    notify.live({
      id,
      title: item.summary || item.title,
      lines: [T.byActor(item.actor.name)],
      link: liveNoticeLink(item, pathname),
    });
    return;
  }

  const { names, rest } = summarizeActors(items);
  notify.live({ id, title: T.manyTitle(items.length), lines: [T.manyBy(names, rest)], link: null });
}
