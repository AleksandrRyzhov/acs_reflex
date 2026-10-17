import { describe, expect, it } from 'bun:test';
import { BurstFolder, summarizeBurst, type BurstItem } from './burst-folder';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
// 14:02 по Москве.
const START = Date.parse('2026-10-13T11:02:00Z');

const item = (offsetMs: number, line = `строка ${offsetMs}`, priority: BurstItem['priority'] = 'normal'): BurstItem => ({
  at: new Date(START + offsetMs),
  line,
  passageLike: true,
  priority,
});

describe('BurstFolder', () => {
  it('порог: пять за минуту — по одному, шестое — в сводку', () => {
    const folder = new BurstFolder();
    const verdicts = Array.from({ length: 7 }, (_, i) => folder.offer('k', item(i * 1000), START + i * 1000));
    expect(verdicts).toEqual(['send', 'send', 'send', 'send', 'send', 'folded', 'folded']);
  });

  it('порог считается за скользящую минуту: пять за минуту и ещё одно через минуту — по одному', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 5; i += 1) expect(folder.offer('k', item(i), START + i)).toBe('send');
    expect(folder.offer('k', item(MINUTE + 10), START + MINUTE + 10)).toBe('send');
  });

  it('ключи независимы: всплеск одного правила не сворачивает другое', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 6; i += 1) folder.offer('a', item(i), START + i);
    expect(folder.offer('b', item(10), START + 10)).toBe('send');
  });

  it('сводка уходит раз в минуту со всеми накопленными строками', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 30; i += 1) folder.offer('k', item(i * 1000), START + i * 1000);
    // Свёрнуты с шестого: 25 строк; окно сводки — минута от первой свёрнутой.
    expect(folder.due(START + 5_000 + MINUTE - 1)).toEqual([]);
    const [summary] = folder.due(START + 5_000 + MINUTE);
    expect(summary!.key).toBe('k');
    expect(summary!.items).toHaveLength(25);
  });

  it('текст сводки: «Проходы 14:02–14:03 (N):», до 30 строк и «и ещё N»', () => {
    const items = Array.from({ length: 33 }, (_, i) => item(i * 2_000, `${i}`));
    const text = summarizeBurst(items, TZ, 30);
    expect(text.title).toBe('Проходы 14:02–14:03 (33):');
    expect(text.lines).toHaveLength(31);
    expect(text.lines![0]).toBe('• 0');
    expect(text.lines!.at(-1)).toBe('и ещё 3');
    const mixed = summarizeBurst([item(0), { ...item(1), passageLike: false }], TZ, 30);
    expect(mixed.title).toBe('События 14:02–14:02 (2):');
  });

  it('возврат: минута с ≤ 5 строк — накопленное сводкой, дальше снова по одному', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 20; i += 1) folder.offer('k', item(i), START + i);
    // Первая сводка: 15 строк — больше порога, следующее окно тоже сводкой.
    const first = folder.due(START + 5 + MINUTE);
    expect(first[0]!.items).toHaveLength(15);
    const windowStart = START + 5 + MINUTE;
    for (let i = 0; i < 3; i += 1) expect(folder.offer('k', item(MINUTE + 100 + i), windowStart + 100 + i)).toBe('folded');
    const second = folder.due(windowStart + MINUTE);
    expect(second[0]!.items).toHaveLength(3);
    expect(folder.offer('k', item(3 * MINUTE), windowStart + MINUTE + 1)).toBe('send');
  });

  it('возврат: пустая минута сводки не шлёт', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 12; i += 1) folder.offer('k', item(i), START + i);
    expect(folder.due(START + 5 + MINUTE)).toHaveLength(1);
    expect(folder.due(START + 5 + 2 * MINUTE)).toEqual([]);
    expect(folder.offer('k', item(3 * MINUTE), START + 3 * MINUTE)).toBe('send');
  });

  it('тревоги не сворачиваются никогда — и в режиме сводки', () => {
    const folder = new BurstFolder();
    for (let i = 0; i < 10; i += 1) expect(folder.offer('k', item(i, 'тревога', 'alarm'), START + i)).toBe('send');
    for (let i = 10; i < 16; i += 1) folder.offer('k', item(i), START + i);
    expect(folder.offer('k', item(20, 'тревога', 'alarm'), START + 20)).toBe('send');
    expect(folder.offer('k', item(21), START + 21)).toBe('folded');
  });

  it('restore — режим сводки с прежним сроком', () => {
    const folder = new BurstFolder();
    // Сводка до перезапуска началась в START: срок — START + минута.
    folder.restore('k', START, [item(0, 'a'), item(1_000, 'b')]);
    expect(folder.dueAt('k')).toBe(START + MINUTE);
    // Новое после запуска — в ту же сводку, а не по одному: счёт «ушедших» с нуля, режим сводки сохранён.
    expect(folder.offer('k', item(2_000, 'c'), START + 2_000)).toBe('folded');
    expect(folder.due(START + MINUTE - 1)).toEqual([]);
    const [summary] = folder.due(START + MINUTE);
    expect(summary!.items.map((entry) => entry.line)).toEqual(['a', 'b', 'c']);
    // Накопилось не больше порога — ключ снова отправляет по одному.
    expect(folder.offer('k', item(MINUTE + 1), START + MINUTE + 1)).toBe('send');
  });

  it('тихий ключ забывается — память не растёт', () => {
    const folder = new BurstFolder();
    folder.offer('k', item(0), START);
    expect(folder.size).toBe(1);
    folder.due(START + MINUTE + 1);
    expect(folder.size).toBe(0);
  });
});
