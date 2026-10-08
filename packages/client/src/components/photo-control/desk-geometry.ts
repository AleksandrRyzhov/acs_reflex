import type { PhotoControlWindowLayout, WindowGeometry } from './usePhotoControlLayout';

/**
 * Геометрия стола фотоконтроля. Высота окна не хранится — она следует из
 * ширины: кадр 16:9, фото из базы 3:4 рядом (колонки 64:27), заголовок и
 * подпись фиксированной высоты (`rx-pc-head`, `rx-pc-info` в theme.css).
 */
const HEAD_PX = 42;
const INFO_PX = 98;
const BORDERS_PX = 2;
const STAGE_GAP_PX = 2;

/** Промежуток между окнами автоматической сетки. */
export const DESK_GAP_PX = 16;
/** Шаг невидимой сетки, к которой прилипают окна, — доля ширины стола. */
const SNAP_STEPS = 48;
/** Уже — подпись и кнопки заголовка не помещаются. */
export const MIN_WINDOW_PX = 280;
/** «Авто» больше четырёх в ряд не ставит: мельче лицо не разглядеть. */
const MAX_AUTO_COLUMNS = 4;

export function windowHeightPx(widthPx: number, dbPhotos: boolean): number {
  const inner = widthPx - BORDERS_PX;
  const frameWidth = dbPhotos ? ((inner - STAGE_GAP_PX) * 64) / 91 : inner;
  return HEAD_PX + (frameWidth * 9) / 16 + INFO_PX + BORDERS_PX;
}

/** Место окна в пикселях стола. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function toPixels(geometry: WindowGeometry, deskWidth: number, dbPhotos: boolean): PixelRect {
  const w = geometry.w * deskWidth;
  return { x: geometry.x * deskWidth, y: geometry.y * deskWidth, w, h: windowHeightPx(w, dbPhotos) };
}

export function toGeometry(rect: Pick<PixelRect, 'x' | 'y' | 'w'>, deskWidth: number): WindowGeometry {
  return { x: rect.x / deskWidth, y: rect.y / deskWidth, w: rect.w / deskWidth };
}

/** Прилипание к сетке: шаг — 1/48 ширины стола. */
export function snap(valuePx: number, deskWidth: number): number {
  const step = deskWidth / SNAP_STEPS;
  return Math.round(valuePx / step) * step;
}

/** Окно целиком на столе по ширине; вниз стол растёт сам. */
export function clampRect(rect: Pick<PixelRect, 'x' | 'y' | 'w'>, deskWidth: number): Pick<PixelRect, 'x' | 'y' | 'w'> {
  const w = Math.min(Math.max(rect.w, Math.min(MIN_WINDOW_PX, deskWidth)), deskWidth);
  return { x: Math.min(Math.max(rect.x, 0), deskWidth - w), y: Math.max(rect.y, 0), w };
}

/**
 * Места всех окон в пикселях. Подвинутые стоят где поставили; неподвинутые —
 * автоматической сеткой, близкой к квадрату (одно — на всю ширину, четыре —
 * 2×2), ниже подвинутых, чтобы не лечь на них.
 */
export function layoutRects(windows: readonly PhotoControlWindowLayout[], deskWidth: number): Map<string, PixelRect> {
  const rects = new Map<string, PixelRect>();
  let bottom = 0;
  for (const window of windows) {
    if (window.geometry === null) continue;
    const rect = toPixels(window.geometry, deskWidth, window.dbPhotos);
    rects.set(window.id, rect);
    bottom = Math.max(bottom, rect.y + rect.h + DESK_GAP_PX);
  }

  const auto = windows.filter((window) => window.geometry === null);
  const columns = Math.min(MAX_AUTO_COLUMNS, Math.max(1, Math.ceil(Math.sqrt(auto.length))));
  const width = (deskWidth - DESK_GAP_PX * (columns - 1)) / columns;
  let y = bottom;
  for (let row = 0; row * columns < auto.length; row++) {
    const items = auto.slice(row * columns, row * columns + columns);
    let rowHeight = 0;
    items.forEach((window, column) => {
      const h = windowHeightPx(width, window.dbPhotos);
      rects.set(window.id, { x: column * (width + DESK_GAP_PX), y, w: width, h });
      rowHeight = Math.max(rowHeight, h);
    });
    y += rowHeight + DESK_GAP_PX;
  }
  return rects;
}
