/**
 * Геометрия стола фотоконтроля — чистые функции без React.
 *
 * Стол — 24 колонки. Окно занимает целое число колонок, а высота следует из
 * ширины: кадр 16:9, фото из базы 3:4 рядом (колонки 64:27), заголовок и
 * подпись фиксированной высоты (`rx-pc-head`, `rx-pc-info` в theme.css).
 * Сверху вниз окна складываются сами: порядок в списке — порядок укладки,
 * каждое ложится под уже уложенные в своих колонках. Поэтому окна не
 * перекрываются ни при какой ширине экрана и после смены размера раскладка та
 * же, только крупнее или мельче: хранятся колонки, а не пиксели.
 */
const HEAD_PX = 42;
const INFO_PX = 98;
const BORDERS_PX = 2;
const STAGE_GAP_PX = 2;

/** Колонок на столе: делится на 1, 2, 3, 4 и 6 окон в ряд. */
export const DESK_COLUMNS = 24;
/** Промежуток между окнами. */
export const DESK_GAP_PX = 16;
/** Уже — лицо в кадре не разглядеть; четыре окна в ряд. */
export const MIN_WINDOW_COLUMNS = 6;
/** На столе уже этого окна идут столбиком: мелкие окна уже не разобрать. */
export const MIN_FLOATING_DESK_PX = 720;
/** «Авто» больше четырёх в ряд не ставит. */
const MAX_AUTO_COLUMNS = 4;
/** Ширина окна, добавленного к уже расставленным, — треть стола. */
const NEW_WINDOW_COLUMNS = 8;
/** Насколько в стороны от цели ищется место, куда окно встанет, никого не сдвигая. */
const SEARCH_REACH_COLUMNS = 12;

/** Место окна на столе: колонка левого края и ширина в колонках. */
export interface WindowCell {
  x: number;
  w: number;
}

/** Окно в укладке. Порядок массива — порядок укладки сверху вниз. */
export interface PlacedWindow extends WindowCell {
  id: string;
  dbPhotos: boolean;
}

/** Место окна в пикселях стола. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function clampCell(cell: WindowCell): WindowCell {
  const w = clamp(Math.round(cell.w), MIN_WINDOW_COLUMNS, DESK_COLUMNS);
  return { x: clamp(Math.round(cell.x), 0, DESK_COLUMNS - w), w };
}

export function windowHeightPx(widthPx: number, dbPhotos: boolean): number {
  const inner = widthPx - BORDERS_PX;
  const frameWidth = dbPhotos ? ((inner - STAGE_GAP_PX) * 64) / 91 : inner;
  return Math.ceil(HEAD_PX + (frameWidth * 9) / 16 + INFO_PX + BORDERS_PX);
}

/** Шаг колонки в пикселях (колонка + промежуток). */
export function columnPitch(deskWidth: number): number {
  return (deskWidth + DESK_GAP_PX) / DESK_COLUMNS;
}

/**
 * Края окна округляются до целых пикселей: на дробных текст расплывается, а
 * соседние окна расходились бы на разный промежуток.
 */
function cellPixels(cell: WindowCell, deskWidth: number): { x: number; w: number } {
  const pitch = columnPitch(deskWidth);
  const left = Math.round(cell.x * pitch);
  const right = Math.round((cell.x + cell.w) * pitch - DESK_GAP_PX);
  return { x: left, w: right - left };
}

/** Укладка: каждое окно — под уже уложенными в своих колонках. */
export function flowRects(items: readonly PlacedWindow[], deskWidth: number): Map<string, PixelRect> {
  const rects = new Map<string, PixelRect>();
  const skyline = new Array<number>(DESK_COLUMNS).fill(0);
  for (const item of items) {
    const { x, w } = cellPixels(item, deskWidth);
    const end = item.x + item.w;
    let y = 0;
    for (let column = item.x; column < end; column++) y = Math.max(y, skyline[column]!);
    const h = windowHeightPx(w, item.dbPhotos);
    rects.set(item.id, { x, y, w, h });
    for (let column = item.x; column < end; column++) skyline[column] = y + h + DESK_GAP_PX;
  }
  return rects;
}

/** Нижний край самого нижнего окна; 0 — окон нет. */
export function contentBottom(rects: ReadonlyMap<string, PixelRect>): number {
  let bottom = 0;
  for (const rect of rects.values()) bottom = Math.max(bottom, rect.y + rect.h);
  return bottom;
}

/** Ровная сетка, близкая к квадрату: одно окно — на всю ширину, четыре — 2×2. */
export function autoCells(count: number): WindowCell[] {
  const columns = clamp(Math.ceil(Math.sqrt(count)), 1, MAX_AUTO_COLUMNS);
  const w = DESK_COLUMNS / columns;
  return Array.from({ length: count }, (_, index) => ({ x: (index % columns) * w, w }));
}

/**
 * Места всех окон. Никто не расставлен — ровная сетка; иначе новое окно
 * встаёт правее последнего, а не помещается — с начала следующего ряда.
 */
export function placeWindows<T extends { id: string; cell: WindowCell | null; dbPhotos: boolean }>(windows: readonly T[]): PlacedWindow[] {
  if (windows.every((window) => window.cell === null)) {
    const cells = autoCells(windows.length);
    return windows.map((window, index) => ({ id: window.id, dbPhotos: window.dbPhotos, ...cells[index]! }));
  }
  let rowEnd = 0;
  return windows.map((window) => {
    let cell = window.cell;
    if (cell === null) cell = { x: rowEnd + NEW_WINDOW_COLUMNS <= DESK_COLUMNS ? rowEnd : 0, w: NEW_WINDOW_COLUMNS };
    rowEnd = cell.x + cell.w;
    return { id: window.id, dbPhotos: window.dbPhotos, x: cell.x, w: cell.w };
  });
}

/** Порядок чтения — сверху вниз, слева направо. Места окон он не меняет. */
export function sortReadingOrder(items: readonly PlacedWindow[], deskWidth: number): PlacedWindow[] {
  const rects = flowRects(items, deskWidth);
  return [...items].sort((a, b) => rects.get(a.id)!.y - rects.get(b.id)!.y || a.x - b.x);
}

export function sameItems(a: readonly PlacedWindow[], b: readonly PlacedWindow[]): boolean {
  return a.length === b.length && a.every((item, index) => item.id === b[index]!.id && item.x === b[index]!.x && item.w === b[index]!.w);
}

/** Окна меняются местами: колонками и очередью укладки. */
function swap(items: readonly PlacedWindow[], firstId: string, secondId: string): PlacedWindow[] {
  const first = items.find((item) => item.id === firstId)!;
  const second = items.find((item) => item.id === secondId)!;
  return items.map((item) => {
    if (item.id === firstId) return { ...second, x: Math.min(first.x, DESK_COLUMNS - second.w) };
    if (item.id === secondId) return { ...first, x: Math.min(second.x, DESK_COLUMNS - first.w) };
    return item;
  });
}

function contains(rect: PixelRect, x: number, y: number): boolean {
  const pad = DESK_GAP_PX / 2;
  return x >= rect.x - pad && x < rect.x + rect.w + pad && y >= rect.y - pad && y < rect.y + rect.h + pad;
}

/**
 * Куда встанет перетаскиваемое окно. Чистая функция от положения окна и
 * раскладки на момент начала: окно, вернувшееся назад, возвращает и соседей.
 *
 * Центр окна над другим окном — они меняются местами. Иначе выбирается место
 * ближе всего к курсору и с наименьшим сдвигом соседей: у самого края соседа
 * окно упирается в него, а не сталкивает вниз.
 */
export function planMove(
  base: readonly PlacedWindow[],
  id: string,
  ghost: { x: number; y: number },
  deskWidth: number,
): readonly PlacedWindow[] {
  const dragged = base.find((item) => item.id === id);
  if (!dragged) return base;
  const baseRects = flowRects(base, deskWidth);
  const own = baseRects.get(id)!;
  const centerX = ghost.x + own.w / 2;
  const centerY = ghost.y + own.h / 2;
  const hit = base.find((item) => item.id !== id && contains(baseRects.get(item.id)!, centerX, centerY));
  if (hit) return swap(base, id, hit.id);

  const pitch = columnPitch(deskWidth);
  const maxX = DESK_COLUMNS - dragged.w;
  const targetX = clamp(Math.round(ghost.x / pitch), 0, maxX);
  const others = base.filter((item) => item.id !== id);
  let best: readonly PlacedWindow[] = base;
  let bestCost = Number.POSITIVE_INFINITY;
  const from = Math.max(0, targetX - SEARCH_REACH_COLUMNS);
  const to = Math.min(maxX, targetX + SEARCH_REACH_COLUMNS);
  for (let x = from; x <= to; x++) {
    for (let index = 0; index <= others.length; index++) {
      const candidate = [...others.slice(0, index), { ...dragged, x }, ...others.slice(index)];
      const rects = flowRects(candidate, deskWidth);
      let pushed = 0;
      // Только вниз: подняться на освободившееся место соседу не мешает.
      for (const other of others) pushed += Math.max(0, rects.get(other.id)!.y - baseRects.get(other.id)!.y);
      const cost = Math.abs(rects.get(id)!.y - ghost.y) + Math.abs(x - targetX) * pitch + pushed;
      if (cost < bestCost - 0.5) {
        bestCost = cost;
        best = candidate;
      }
    }
  }
  return sameItems(best, base) ? base : best;
}

/** Новая ширина окна; соседей, на которых оно легло, укладка сдвигает вниз. */
export function planResize(base: readonly PlacedWindow[], id: string, columns: number): readonly PlacedWindow[] {
  return base.map((item) =>
    item.id === id ? { ...item, w: clamp(Math.round(columns), MIN_WINDOW_COLUMNS, DESK_COLUMNS - item.x) } : item,
  );
}

/**
 * Шаг стрелкой. Влево-вправо окно идёт на колонку, пока никого не задевает, а
 * упёршись в соседа — меняется с ним местами. Вверх-вниз меняется с ближайшим
 * окном в своих колонках. `base` — в порядке чтения.
 */
export function planStep(base: readonly PlacedWindow[], id: string, dx: number, dy: number, deskWidth: number): readonly PlacedWindow[] {
  const item = base.find((candidate) => candidate.id === id);
  if (!item) return base;
  const rects = flowRects(base, deskWidth);
  const own = rects.get(id)!;
  const others = base.filter((other) => other.id !== id);
  const overlaps = (other: PlacedWindow, x: number) => other.x < x + item.w && x < other.x + other.w;

  if (dx !== 0) {
    const x = clamp(item.x + dx, 0, DESK_COLUMNS - item.w);
    if (x === item.x) return base;
    const neighbor = others.find((other) => rects.get(other.id)!.y === own.y && overlaps(other, x));
    if (neighbor) return swap(base, id, neighbor.id);
    const moved = base.map((other) => (other.id === id ? { ...other, x } : other));
    const movedRects = flowRects(moved, deskWidth);
    return base.every((other) => movedRects.get(other.id)!.y === rects.get(other.id)!.y) ? moved : base;
  }

  const candidates = others
    .filter((other) => overlaps(other, item.x) && (dy < 0 ? rects.get(other.id)!.y < own.y : rects.get(other.id)!.y > own.y))
    .sort((a, b) => (rects.get(a.id)!.y - rects.get(b.id)!.y) * dy);
  return candidates[0] ? swap(base, id, candidates[0].id) : base;
}
