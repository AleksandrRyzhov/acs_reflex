import { describe, expect, it } from 'bun:test';
import {
  findIntervalIssues,
  formatTimeOfDay,
  MAX_INTERVALS_PER_DAY,
  parseTimeOfDay,
  type IntervalLike,
} from './intervals';

describe('parseTimeOfDay', () => {
  it('разбирает корректное время', () => {
    expect(parseTimeOfDay('08:00')).toBe(480);
    expect(parseTimeOfDay('8:05')).toBe(485);
    expect(parseTimeOfDay('24:00')).toBe(1440);
  });

  it('отклоняет всё вне 00:00–24:00 и мусор', () => {
    expect(parseTimeOfDay('24:01')).toBeNull();
    expect(parseTimeOfDay('25:00')).toBeNull();
    expect(parseTimeOfDay('12:60')).toBeNull();
    expect(parseTimeOfDay('abc')).toBeNull();
    expect(parseTimeOfDay('')).toBeNull();
  });
});

describe('formatTimeOfDay', () => {
  it('форматирует минуты в ЧЧ:ММ', () => {
    expect(formatTimeOfDay(1440)).toBe('24:00');
    expect(formatTimeOfDay(5)).toBe('00:05');
  });
});

function interval(weekday: number, startMinute: number, endMinute: number): IntervalLike {
  return { weekday, startMinute, endMinute };
}

describe('findIntervalIssues', () => {
  it('пересекающиеся интервалы дают overlap на том, что начинается позже', () => {
    const intervals = [interval(1, 8 * 60, 12 * 60), interval(1, 10 * 60, 14 * 60)];
    const issues = findIntervalIssues(intervals);
    expect(issues).toEqual([{ index: 1, field: 'startMinute', kind: 'overlap', otherIndex: 0 }]);
  });

  it('касание концов интервалом не считается', () => {
    const intervals = [interval(1, 8 * 60, 12 * 60), interval(1, 12 * 60, 17 * 60)];
    expect(findIntervalIssues(intervals)).toEqual([]);
  });

  it('полностью совпадающие интервалы — пересечение', () => {
    const intervals = [interval(1, 8 * 60, 12 * 60), interval(1, 8 * 60, 12 * 60)];
    const issues = findIntervalIssues(intervals);
    expect(issues).toEqual([{ index: 1, field: 'startMinute', kind: 'overlap', otherIndex: 0 }]);
  });

  it('вложенный интервал — пересечение', () => {
    const intervals = [interval(1, 8 * 60, 18 * 60), interval(1, 10 * 60, 12 * 60)];
    const issues = findIntervalIssues(intervals);
    // Второй начинается позже — ошибка на нём.
    expect(issues).toEqual([{ index: 1, field: 'startMinute', kind: 'overlap', otherIndex: 0 }]);
  });

  it('при равном начале ошибка на том, что дальше в массиве', () => {
    const intervals = [interval(1, 8 * 60, 12 * 60), interval(1, 8 * 60, 10 * 60)];
    const issues = findIntervalIssues(intervals);
    expect(issues).toEqual([{ index: 1, field: 'startMinute', kind: 'overlap', otherIndex: 0 }]);
  });

  it('интервалы в разные дни не пересекаются', () => {
    const intervals = [interval(1, 8 * 60, 12 * 60), interval(2, 8 * 60, 12 * 60)];
    expect(findIntervalIssues(intervals)).toEqual([]);
  });

  it('восемь интервалов в день — без ошибок', () => {
    const intervals = Array.from({ length: MAX_INTERVALS_PER_DAY }, (_, i) => interval(1, i * 60, i * 60 + 30));
    expect(findIntervalIssues(intervals)).toEqual([]);
  });

  it('девять интервалов в день — одна ошибка dayLimit на девятом', () => {
    const intervals = Array.from({ length: 9 }, (_, i) => interval(1, i * 60, i * 60 + 30));
    const issues = findIntervalIssues(intervals);
    expect(issues).toEqual([{ index: 8, field: 'startMinute', kind: 'dayLimit' }]);
  });

  it('индексы ссылаются на исходный, не отсортированный массив', () => {
    // Порядок в массиве — по убыванию времени начала.
    const intervals = [
      interval(1, 20 * 60, 22 * 60),
      interval(1, 10 * 60, 12 * 60),
      interval(1, 0, 2 * 60),
    ];
    expect(findIntervalIssues(intervals)).toEqual([]);
  });
});
