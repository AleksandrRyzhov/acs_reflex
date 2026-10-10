import { describe, expect, it } from 'bun:test';
import { UI_MESSAGES, formatDowntime, pluralizeMinutes } from './ui';

describe('formatDowntime', () => {
  it('два старших разряда, без нулевых', () => {
    expect(formatDowntime(40_000)).toBe('40 с');
    expect(formatDowntime(5 * 60_000)).toBe('5 мин');
    expect(formatDowntime(2 * 3_600_000 + 5 * 60_000 + 12_000)).toBe('2 ч 5 мин');
    expect(formatDowntime(3 * 86_400_000 + 4 * 3_600_000 + 60_000)).toBe('3 дня 4 ч');
    expect(formatDowntime(86_400_000)).toBe('1 день');
  });

  it('меньше секунды и отрицательное (часы сервера сдвинулись) — «0 с»', () => {
    expect(formatDowntime(300)).toBe('0 с');
    expect(formatDowntime(-5_000)).toBe('0 с');
  });
});

describe('pluralizeMinutes — винительный падеж («на N минут»)', () => {
  it.each([
    [1, 'минуту'],
    [2, 'минуты'],
    [4, 'минуты'],
    [5, 'минут'],
    [11, 'минут'],
    [14, 'минут'],
    [21, 'минуту'],
    [22, 'минуты'],
    [112, 'минут'],
    [121, 'минуту'],
  ])('%d — %s', (count, word) => {
    expect(pluralizeMinutes(count)).toBe(word);
  });
});

describe('баннер расхождения часов (шаг 81)', () => {
  it('называет направление и число минут', () => {
    expect(UI_MESSAGES.serverClock.skewText(7, true)).toStartWith('Часы сервера спешат на 7 минут');
    expect(UI_MESSAGES.serverClock.skewText(21, false)).toStartWith('Часы сервера отстают на 21 минуту');
  });
});
