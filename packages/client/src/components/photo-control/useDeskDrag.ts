import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { clampRect, snap, type PixelRect } from './desk-geometry';

/** Окно у края экрана — страница прокручивается сама на столько пикселей за кадр. */
const EDGE_PX = 48;
const SCROLL_STEP_PX = 14;

type Rect = Pick<PixelRect, 'x' | 'y' | 'w'>;

/** Окно, которое сейчас тянут: его место — отсюда, а не из раскладки. */
export interface LiveRect {
  id: string;
  rect: Rect;
}

/**
 * Перемещение и размер окон стола (DESIGN.md, «Перетаскивание»): Pointer
 * Events, а не HTML5 drag&drop — его нет на сенсорных экранах. Тянуть — за
 * заголовок, размер — за угол; окно прилипает к сетке уже на ходу. С
 * клавиатуры — стрелками на ручке (Shift + ←/→ — ширина). Esc отменяет; у
 * края окна браузера страница прокручивается сама.
 *
 * Пока тянут, меняется только `live` — перерисовываются тянущееся окно и
 * стол; раскладка (и `localStorage`) пишется один раз, на отпускании.
 */
export function useDeskDrag(options: {
  deskWidth: number;
  rects: ReadonlyMap<string, PixelRect>;
  commit: (id: string, rect: Rect) => void;
  bringToFront: (id: string) => void;
}) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [live, setLive] = useState<LiveRect | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const start = useCallback((id: string, mode: 'move' | 'resize', event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // Кнопки заголовка (настройки, развернуть, скрыть) не тянут окно.
    if (mode === 'move' && (event.target as Element).closest('button, a, input, [data-no-drag]')) return;
    const origin = optionsRef.current.rects.get(id);
    if (!origin) return;
    event.preventDefault();
    optionsRef.current.bringToFront(id);

    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    handle.setPointerCapture(pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const startScroll = window.scrollY;
    let lastY = event.clientY;
    let current: Rect = { x: origin.x, y: origin.y, w: origin.w };
    let frame = 0;

    const place = (clientX: number, clientY: number) => {
      const { deskWidth } = optionsRef.current;
      const dx = clientX - startX;
      const dy = clientY - startY + (window.scrollY - startScroll);
      const raw =
        mode === 'move'
          ? { x: snap(origin.x + dx, deskWidth), y: snap(origin.y + dy, deskWidth), w: origin.w }
          : { x: origin.x, y: origin.y, w: snap(origin.w + dx, deskWidth) };
      current = clampRect(raw, deskWidth);
      setLive({ id, rect: current });
    };

    let lastX = event.clientX;
    const scroll = () => {
      const delta = lastY < EDGE_PX ? -SCROLL_STEP_PX : lastY > window.innerHeight - EDGE_PX ? SCROLL_STEP_PX : 0;
      if (delta !== 0) {
        window.scrollBy(0, delta);
        place(lastX, lastY);
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);

    const onMove = (moveEvent: PointerEvent) => {
      lastX = moveEvent.clientX;
      lastY = moveEvent.clientY;
      place(moveEvent.clientX, moveEvent.clientY);
    };
    const finish = (commit: boolean) => {
      cleanup();
      if (commit && (current.x !== origin.x || current.y !== origin.y || current.w !== origin.w)) {
        optionsRef.current.commit(id, current);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        finish(false);
      }
    };
    const cleanup = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      cleanupRef.current = null;
      setLive(null);
    };

    cleanupRef.current?.();
    cleanupRef.current = cleanup;
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  }, []);

  const startMove = useCallback((id: string, event: ReactPointerEvent<HTMLElement>) => start(id, 'move', event), [start]);
  const startResize = useCallback((id: string, event: ReactPointerEvent<HTMLElement>) => start(id, 'resize', event), [start]);

  /** Стрелки на ручке — на шаг сетки; Shift + ←/→ — ширина. */
  const keyNudge = useCallback((id: string, event: KeyboardEvent<HTMLElement>) => {
    const dx = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const dy = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (dx === 0 && dy === 0) return;
    const { deskWidth, rects, commit } = optionsRef.current;
    const origin = rects.get(id);
    if (!origin) return;
    event.preventDefault();
    const step = snap(deskWidth / 48, deskWidth) || 1;
    const next = event.shiftKey
      ? { x: origin.x, y: origin.y, w: snap(origin.w + dx * step, deskWidth) }
      : { x: snap(origin.x + dx * step, deskWidth), y: snap(origin.y + dy * step, deskWidth), w: origin.w };
    commit(id, clampRect(next, deskWidth));
  }, []);

  return { live, startMove, startResize, keyNudge };
}
