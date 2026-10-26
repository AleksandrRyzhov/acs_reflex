import { describe, expect, it } from 'bun:test';
import { cooperativeMap } from './cooperative-map';
import { expectRejects } from '../../testing/expect-rejects';

/** Занимает процессор `ms` миллисекунд — как расчёт дня одного сотрудника. */
function busy(ms: number): void {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // ждём
  }
}

describe('cooperativeMap', () => {
  it('результат и порядок — как у Array.map, индекс передаётся', async () => {
    expect(await cooperativeMap([3, 1, 2], (value, index) => `${index}:${value * 2}`)).toEqual(['0:6', '1:2', '2:4']);
    expect(await cooperativeMap([], (value: number) => value)).toEqual([]);
  });

  it('долгий расчёт не держит цикл событий: таймер срабатывает посреди него, а не после', async () => {
    let timerFiredAt: number | null = null;
    let finishedAt = 0;
    setTimeout(() => {
      timerFiredAt = performance.now();
    }, 0);

    await cooperativeMap(Array.from({ length: 40 }), () => busy(5), 10);
    finishedAt = performance.now();

    expect(timerFiredAt).not.toBeNull();
    // ~200 мс расчёта; таймер должен успеть в первом же окне, задолго до конца.
    expect(finishedAt - timerFiredAt!).toBeGreaterThan(100);
  });

  it('ошибка в map отклоняет обещание, остальное не считается', async () => {
    const seen: number[] = [];
    const failure = await expectRejects(() =>
      cooperativeMap([1, 2, 3], (value) => {
        seen.push(value);
        if (value === 2) throw new Error('boom');
        return value;
      }),
    );
    expect((failure as Error).message).toBe('boom');
    expect(seen).toEqual([1, 2]);
  });
});
