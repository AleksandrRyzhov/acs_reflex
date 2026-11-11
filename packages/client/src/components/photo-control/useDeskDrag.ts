import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { DESK_GAP_PX, columnPitch, planMove, planResize, planStep, sameItems, sortReadingOrder, type PixelRect, type PlacedWindow } from './desk-geometry';

/** Окно у края экрана — страница прокручивается сама на столько пикселей за кадр. */
const EDGE_PX = 48;
const SCROLL_STEP_PX = 14;
/** Сдвиг курсора меньше этого — нажатие, а не перетаскивание. */
const DRAG_THRESHOLD_PX = 4;
/** Столько соседи плавно едут на новые места — как `transition` у `rx-pc-window`. */
const SETTLE_MS = 220;

/** Что сейчас тянут и как при этом лягут окна. */
export interface DeskDrag {
  id: string;
  mode: 'move' | 'resize';
  items: readonly PlacedWindow[];
}

/** В полноэкранном режиме прокручивается не страница, а сам экран фотоконтроля. */
const scroller = (): Element => document.fullscreenElement ?? document.scrollingElement ?? document.documentElement;

/**
 * Перемещение и размер окон стола (DESIGN.md, «Перетаскивание»): Pointer
 * Events, а не HTML5 drag&drop — его нет на сенсорных экранах. Тянуть — за
 * заголовок, размер — за угол. С клавиатуры — стрелками на ручке (Shift +
 * ←/→ — ширина). Esc отменяет; у края окна браузера страница прокручивается.
 *
 * Окно идёт за курсором напрямую через CSS-переменные, минуя React; состояние
 * меняется, только когда меняется будущая раскладка. Раскладка (и
 * `localStorage`) пишется один раз, на отпускании.
 */
export function useDeskDrag(options: {
  deskWidth: number;
  items: readonly PlacedWindow[];
  rects: ReadonlyMap<string, PixelRect>;
  commit: (items: readonly PlacedWindow[]) => void;
}) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [drag, setDrag] = useState<DeskDrag | null>(null);
  const [settling, setSettling] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(
    () => () => {
      cancelRef.current?.();
      clearTimeout(settleTimerRef.current);
    },
    [],
  );

  const settle = useCallback(() => {
    setSettling(true);
    clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => setSettling(false), SETTLE_MS);
  }, []);

  const start = useCallback(
    (id: string, mode: DeskDrag['mode'], event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const target = event.target as Element;
      // Панель настроек — портал: в DOM она вне заголовка, но её нажатия всплывают
      // сюда по дереву React, и захват указателя забирал бы у переключателей клик.
      if (!event.currentTarget.contains(target)) return;
      // Кнопки заголовка (настройки, развернуть, скрыть) не тянут окно.
      if (mode === 'move' && target.closest('button, a, input, label, [data-no-drag]')) return;
      const { deskWidth, items, rects } = optionsRef.current;
      const origin = rects.get(id);
      const element = event.currentTarget.closest<HTMLElement>('.rx-pc-window');
      if (!origin || !element) return;
      event.preventDefault();
      cancelRef.current?.();

      const handle = event.currentTarget;
      const pointerId = event.pointerId;
      handle.setPointerCapture(pointerId);
      const base = sortReadingOrder(items, deskWidth);
      const startX = event.clientX;
      const startY = event.clientY;
      const startScroll = scroller().scrollTop;
      let lastX = startX;
      let lastY = startY;
      let lastScroll = startScroll;
      let dirty = false;
      let active = false;
      let plan: readonly PlacedWindow[] = base;
      let frame = 0;

      const place = () => {
        const dx = lastX - startX;
        const dy = lastY - startY + (scroller().scrollTop - startScroll);
        let next: readonly PlacedWindow[];
        if (mode === 'move') {
          const ghost = { x: Math.min(Math.max(origin.x + dx, 0), deskWidth - origin.w), y: Math.max(origin.y + dy, 0) };
          element.style.setProperty('--rx-pc-dx', `${ghost.x - origin.x}px`);
          element.style.setProperty('--rx-pc-dy', `${ghost.y - origin.y}px`);
          next = planMove(base, id, ghost, deskWidth);
        } else {
          next = planResize(base, id, (origin.w + dx + DESK_GAP_PX) / columnPitch(deskWidth));
        }
        if (!sameItems(next, plan)) {
          plan = next;
          setDrag({ id, mode, items: next });
        }
      };

      const tick = () => {
        // Ширина стола сменилась на ходу: пиксели начала уже ничего не значат.
        if (optionsRef.current.deskWidth !== deskWidth) {
          finish(false);
          return;
        }
        if (active) {
          const delta = lastY < EDGE_PX ? -SCROLL_STEP_PX : lastY > window.innerHeight - EDGE_PX ? SCROLL_STEP_PX : 0;
          if (delta !== 0) scroller().scrollBy(0, delta);
          const scrollNow = scroller().scrollTop;
          if (dirty || scrollNow !== lastScroll) {
            dirty = false;
            lastScroll = scrollNow;
            place();
          }
        }
        frame = requestAnimationFrame(tick);
      };

      const onMove = (moveEvent: PointerEvent) => {
        lastX = moveEvent.clientX;
        lastY = moveEvent.clientY;
        dirty = true;
        if (!active && Math.hypot(lastX - startX, lastY - startY) >= DRAG_THRESHOLD_PX) {
          active = true;
          setDrag({ id, mode, items: base });
        }
      };
      const teardown = () => {
        cancelAnimationFrame(frame);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onCancel);
        handle.removeEventListener('lostpointercapture', onCancel);
        window.removeEventListener('keydown', onKey, true);
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        element.style.removeProperty('--rx-pc-dx');
        element.style.removeProperty('--rx-pc-dy');
        cancelRef.current = null;
      };
      const finish = (apply: boolean) => {
        teardown();
        if (!active) return;
        setDrag(null);
        settle();
        if (apply && !sameItems(plan, base)) optionsRef.current.commit(plan);
      };
      const onUp = () => {
        // Последнее движение могло не дойти до кадра — без этого окно встало бы чуть раньше курсора.
        if (active && dirty) place();
        finish(true);
      };
      const onCancel = () => finish(false);
      const onKey = (keyEvent: globalThis.KeyboardEvent) => {
        if (keyEvent.key === 'Escape' && active) {
          keyEvent.preventDefault();
          finish(false);
        }
      };

      cancelRef.current = () => finish(false);
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onCancel);
      handle.addEventListener('lostpointercapture', onCancel);
      window.addEventListener('keydown', onKey, true);
      frame = requestAnimationFrame(tick);
    },
    [settle],
  );

  const startMove = useCallback((id: string, event: ReactPointerEvent<HTMLElement>) => start(id, 'move', event), [start]);
  const startResize = useCallback((id: string, event: ReactPointerEvent<HTMLElement>) => start(id, 'resize', event), [start]);

  /** Стрелки на ручке: шаг по колонкам и обмен с соседом; Shift + ←/→ — ширина. */
  const keyNudge = useCallback(
    (id: string, event: KeyboardEvent<HTMLElement>) => {
      const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if (dx === 0 && dy === 0) return;
      event.preventDefault();
      const { deskWidth, items, commit } = optionsRef.current;
      const base = sortReadingOrder(items, deskWidth);
      const item = base.find((candidate) => candidate.id === id);
      if (!item) return;
      const next = event.shiftKey ? (dx === 0 ? base : planResize(base, id, item.w + dx)) : planStep(base, id, dx, dy, deskWidth);
      if (sameItems(next, base)) return;
      settle();
      commit(next);
    },
    [settle],
  );

  return { drag, animating: drag !== null || settling, startMove, startResize, keyNudge };
}
