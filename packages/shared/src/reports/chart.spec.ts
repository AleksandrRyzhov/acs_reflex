import { describe, expect, it } from 'bun:test';
import { chartLabelEvery, chartScale } from './chart';

const bars = (...values: number[]) => values.map((value, index) => ({ label: String(index + 1), value }));

describe('chartScale — деления оси Y графика отчёта', () => {
  it('проценты — 0…100 четвертями', () => {
    expect(chartScale({ unit: '%', bars: bars(71, 92, 100), target: 90 })).toEqual({ max: 100, ticks: [0, 25, 50, 75, 100] });
  });

  it('все нули — ось есть', () => {
    expect(chartScale({ unit: '%', bars: bars(0, 0) }).max).toBe(100);
    expect(chartScale({ unit: 'people', bars: bars(0, 0) })).toEqual({ max: 2, ticks: [0, 1, 2] });
    expect(chartScale({ unit: 'hours', bars: [] })).toEqual({ max: 2, ticks: [0, 1, 2] });
  });

  it('люди — круглый целый шаг, 3–5 делений, верх не ниже максимума', () => {
    for (const top of [1, 3, 7, 10, 17, 23, 41, 99, 230, 1999]) {
      const { max, ticks } = chartScale({ unit: 'people', bars: bars(top) });
      expect(max).toBeGreaterThanOrEqual(top);
      expect(ticks.length).toBeGreaterThanOrEqual(3);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
    expect(chartScale({ unit: 'people', bars: bars(17) }).ticks).toEqual([0, 5, 10, 15, 20]);
  });

  it('линия нормы попадает в шкалу', () => {
    expect(chartScale({ unit: 'hours', bars: bars(3), target: 8 }).max).toBeGreaterThanOrEqual(8);
  });
});

describe('chartLabelEvery — шаг подписей оси X', () => {
  it('влезают все — каждая; тесно — каждая N-я', () => {
    expect(chartLabelEvery(7, 60, 30)).toBe(1);
    expect(chartLabelEvery(31, 10, 30)).toBe(3);
    expect(chartLabelEvery(1, 5, 30)).toBe(1);
  });
});
