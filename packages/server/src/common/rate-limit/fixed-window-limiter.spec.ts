import { describe, expect, it } from 'bun:test';
import { FixedWindowLimiter } from './fixed-window-limiter';

describe('FixedWindowLimiter', () => {
  function limiter(limit: number) {
    let now = 1_000_000;
    const instance = new FixedWindowLimiter(limit, 60_000, () => now);
    return { instance, advance: (ms: number) => (now += ms) };
  }

  it('limit запросов в окне проходят, следующий — нет', () => {
    const { instance } = limiter(3);
    expect([1, 2, 3, 4].map(() => instance.take('10.0.0.1'))).toEqual([true, true, true, false]);
  });

  it('ключи считаются отдельно', () => {
    const { instance } = limiter(1);
    expect(instance.take('10.0.0.1')).toBe(true);
    expect(instance.take('10.0.0.2')).toBe(true);
    expect(instance.take('10.0.0.1')).toBe(false);
  });

  it('новое окно — счёт с нуля', () => {
    const { instance, advance } = limiter(1);
    instance.take('10.0.0.1');
    advance(59_999);
    expect(instance.take('10.0.0.1')).toBe(false);
    advance(1);
    expect(instance.take('10.0.0.1')).toBe(true);
  });

  it('устаревшие окна вычищаются не чаще раза в минуту', () => {
    const { instance, advance } = limiter(5);
    instance.take('10.0.0.1');
    instance.take('10.0.0.2');
    advance(60_000);
    instance.take('10.0.0.3');
    expect(instance.size).toBe(1);
  });
});
