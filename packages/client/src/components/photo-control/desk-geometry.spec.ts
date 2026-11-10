import { describe, expect, it } from 'bun:test';
import {
  DESK_COLUMNS,
  DESK_GAP_PX,
  MIN_WINDOW_COLUMNS,
  autoCells,
  clampCell,
  flowRects,
  placeWindows,
  planMove,
  planResize,
  planStep,
  sameItems,
  sortReadingOrder,
  type PixelRect,
  type PlacedWindow,
} from './desk-geometry';
import { convertLayoutV2 } from './usePhotoControlLayout';

const DESK = 1416;
const win = (id: string, x: number, w: number): PlacedWindow => ({ id, x, w });

/** Сетка 2×2 из одинаковых окон: a b / c d. */
const grid2x2 = [win('a', 0, 12), win('b', 12, 12), win('c', 0, 12), win('d', 12, 12)];

function assertNoOverlap(rects: ReadonlyMap<string, PixelRect>) {
  const list = [...rects.entries()];
  for (const [idA, a] of list) {
    for (const [idB, b] of list) {
      if (idA >= idB) continue;
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(`${idA}/${idB}: ${apart}`).toBe(`${idA}/${idB}: true`);
    }
  }
}

describe('укладка', () => {
  it('окна не перекрываются при любой ширине стола', () => {
    const items = [win('a', 0, 16), win('b', 8, 8), win('c', 16, 8), win('d', 2, 6), win('e', 0, 24)];
    for (const width of [960, 1100, 1366, 1920, 3200]) assertNoOverlap(flowRects(items, width));
  });

  it('раскладка масштабируется: колонки те же, край окна — в той же доле стола', () => {
    const items = [win('a', 0, 8), win('b', 8, 16)];
    for (const width of [1000, 1600, 2400]) {
      const rects = flowRects(items, width);
      expect(Math.abs(rects.get('b')!.x / (width + DESK_GAP_PX) - 8 / DESK_COLUMNS)).toBeLessThan(0.002);
      expect(rects.get('b')!.y).toBe(0);
    }
  });

  it('промежуток между соседями одинаковый', () => {
    const rects = flowRects([win('a', 0, 8), win('b', 8, 8), win('c', 16, 8)], 1000);
    const a = rects.get('a')!;
    const b = rects.get('b')!;
    const c = rects.get('c')!;
    expect(Math.abs(b.x - (a.x + a.w) - DESK_GAP_PX)).toBeLessThanOrEqual(1);
    expect(Math.abs(c.x - (b.x + b.w) - DESK_GAP_PX)).toBeLessThanOrEqual(1);
    expect(c.x + c.w).toBe(1000);
  });

  it('порядок чтения не меняет места окон', () => {
    const items = [win('b', 12, 12), win('a', 0, 12), win('c', 6, 12)];
    const sorted = sortReadingOrder(items, DESK);
    expect(sorted.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(flowRects(sorted, DESK)).toEqual(flowRects(items, DESK));
  });

  it('автосетка близка к квадрату и ровно делит 24 колонки', () => {
    expect(autoCells(1)).toEqual([{ x: 0, w: 24 }]);
    expect(autoCells(4).map((cell) => cell.w)).toEqual([12, 12, 12, 12]);
    expect(autoCells(7).map((cell) => cell.x)).toEqual([0, 8, 16, 0, 8, 16, 0]);
    expect(autoCells(20)[3]).toEqual({ x: 18, w: 6 });
  });

  it('новое окно встаёт правее последнего, а не поместившись — с начала ряда', () => {
    const windows = [
      { id: 'a', cell: { x: 0, w: 12 } },
      { id: 'b', cell: null },
      { id: 'c', cell: null },
    ];
    expect(placeWindows(windows).map(({ x, w }) => [x, w])).toEqual([[0, 12], [12, 8], [0, 8]]);
  });

  it('испорченная ячейка приводится к сетке', () => {
    expect(clampCell({ x: 30, w: 2 })).toEqual({ x: 24 - MIN_WINDOW_COLUMNS, w: MIN_WINDOW_COLUMNS });
    expect(clampCell({ x: -3.4, w: 40 })).toEqual({ x: 0, w: 24 });
  });
});

describe('перетаскивание', () => {
  const rects = flowRects(grid2x2, DESK);
  const at = (id: string) => rects.get(id)!;

  it('небольшой сдвиг к соседу никого не трогает', () => {
    expect(sameItems(planMove(grid2x2, 'a', { x: at('a').x + 40, y: 0 }, DESK), grid2x2)).toBe(true);
  });

  it('центр окна над соседом — обмен местами, без каскада', () => {
    const result = planMove(grid2x2, 'a', { x: at('b').x - 20, y: 10 }, DESK);
    expect(result.map((item) => item.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(result.find((item) => item.id === 'a')!.x).toBe(12);
    expect(result.find((item) => item.id === 'b')!.x).toBe(0);
    assertNoOverlap(flowRects(result, DESK));
  });

  it('вернувшееся окно возвращает раскладку: результат зависит только от положения', () => {
    planMove(grid2x2, 'a', { x: at('b').x, y: 0 }, DESK);
    expect(sameItems(planMove(grid2x2, 'a', { x: at('a').x, y: at('a').y }, DESK), grid2x2)).toBe(true);
  });

  it('брошенное под всеми окнами встаёт в конец нужной колонки', () => {
    const result = planMove(grid2x2, 'a', { x: at('b').x, y: at('d').y + at('d').h + 200 }, DESK);
    expect(result.at(-1)!.id).toBe('a');
    expect(result.at(-1)!.x).toBe(12);
  });

  it('брошенное ниже всех в своей же колонке уходит вниз, а не возвращается наверх', () => {
    const items = [win('a', 0, 8), win('b', 8, 8), win('c', 16, 8), win('d', 0, 8), win('e', 8, 8), win('f', 16, 8), win('g', 0, 8)];
    const r = flowRects(items, DESK);
    const g = r.get('g')!;
    const result = planMove(items, 'a', { x: 0, y: g.y + g.h + 100 }, DESK);
    expect(result.at(-1)!.id).toBe('a');
    expect(flowRects(result, DESK).get('a')!.y).toBeGreaterThan(r.get('d')!.y);
  });

  it('окно садится в свободное место ряда, не сдвигая соседей', () => {
    const items = [win('a', 0, 8), win('b', 8, 8), win('c', 0, 8)];
    const r = flowRects(items, DESK);
    const result = planMove(items, 'c', { x: r.get('b')!.x + r.get('b')!.w + 8, y: 5 }, DESK);
    const after = flowRects(result, DESK);
    expect(result.find((item) => item.id === 'c')!.x).toBe(16);
    expect(after.get('c')!.y).toBe(0);
    expect(after.get('a')!.y).toBe(0);
    expect(after.get('b')!.y).toBe(0);
  });

  it('вся раскладка остаётся без перекрытий при проводке окна по столу', () => {
    for (let x = 0; x <= DESK; x += 37) {
      for (let y = 0; y <= 1200; y += 41) {
        const result = planMove(grid2x2, 'c', { x: Math.min(x, DESK - at('c').w), y }, DESK);
        assertNoOverlap(flowRects(result, DESK));
        expect(result.length).toBe(4);
      }
    }
  });
});

describe('ширина', () => {
  it('не меньше минимума и не шире края стола', () => {
    const items = [win('a', 12, 12)];
    expect(planResize(items, 'a', 2)[0]!.w).toBe(MIN_WINDOW_COLUMNS);
    expect(planResize(items, 'a', 99)[0]!.w).toBe(12);
  });

  it('расширенное окно сталкивает соседа вниз, а не наезжает', () => {
    const items = [win('a', 0, 8), win('b', 8, 8)];
    const after = flowRects(planResize(items, 'a', 12), DESK);
    assertNoOverlap(after);
    expect(after.get('a')!.y).toBe(0);
    expect(after.get('b')!.y).toBeGreaterThan(0);
  });
});

describe('клавиатура', () => {
  it('стрелка двигает на колонку, пока есть свободное место', () => {
    const items = [win('a', 0, 8), win('b', 16, 8)];
    expect(planStep(items, 'a', 1, 0, DESK)[0]!.x).toBe(1);
  });

  it('упёрлось в соседа — меняется с ним местами', () => {
    const result = planStep(grid2x2, 'a', 1, 0, DESK);
    expect(result[0]!.id).toBe('b');
    expect(result[1]!.x).toBe(12);
  });

  it('вниз и вверх — обмен с ближайшим в своих колонках', () => {
    const result = planStep(grid2x2, 'a', 0, 1, DESK);
    expect(result.map((item) => item.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(sameItems(planStep(result, 'a', 0, -1, DESK), grid2x2)).toBe(true);
  });

  it('у края стола стрелка ничего не делает', () => {
    expect(sameItems(planStep(grid2x2, 'a', -1, 0, DESK), grid2x2)).toBe(true);
    expect(sameItems(planStep(grid2x2, 'a', 0, -1, DESK), grid2x2)).toBe(true);
  });
});

describe('перенос раскладки v2', () => {
  it('доли ширины — в колонки, настройки оператора сохраняются, порядок — сверху вниз', () => {
    const converted = convertLayoutV2(
      JSON.stringify({
        windows: [
          { id: 'low', geometry: { x: 0.5, y: 0.4, w: 0.25 }, dbPhotos: false, holdSeconds: 60 },
          { id: 'top', geometry: { x: 0, y: 0, w: 0.325 }, dbPhotos: true, holdSeconds: 10 },
          { id: 'auto', geometry: null, dbPhotos: true, holdSeconds: 20 },
        ],
      }),
    );
    expect(converted!.windows).toEqual([
      { id: 'top', cell: { x: 0, w: 8 }, dbPhotos: true, holdSeconds: 10 },
      { id: 'low', cell: { x: 12, w: 6 }, dbPhotos: false, holdSeconds: 60 },
      { id: 'auto', cell: null, dbPhotos: true, holdSeconds: 20 },
    ]);
  });

  it('время показа: своё значение и «до следующего прохода» сохраняются, неверное — значение по умолчанию', () => {
    const holds = [45, 7200, null, 0, -5, 1.5, 'x', undefined];
    const converted = convertLayoutV2(
      JSON.stringify({ windows: holds.map((holdSeconds, index) => ({ id: String(index), geometry: null, dbPhotos: true, holdSeconds })) }),
    );
    expect(converted!.windows!.map((window) => window.holdSeconds)).toEqual([45, 7200, null, 20, 20, 20, 20, 20]);
  });

  it('мусор не роняет страницу', () => {
    expect(convertLayoutV2('{нет')).toBeNull();
    expect(convertLayoutV2('{"windows":3}')).toBeNull();
  });
});
