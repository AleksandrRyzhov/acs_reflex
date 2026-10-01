import { describe, expect, test } from 'bun:test';
import { ThrottledLog } from './throttled-log';

function setup(intervalMs = 60_000) {
  const lines: Array<{ level: 'warn' | 'error'; message: string; stack?: string }> = [];
  let now = 0;
  const log = new ThrottledLog(
    {
      warn: (message: string) => lines.push({ level: 'warn', message }),
      error: (message: string, stack?: string) => lines.push({ level: 'error', message, stack }),
    },
    intervalMs,
    () => now,
  );
  return { log, lines, at: (ms: number) => (now = ms) };
}

describe('ограничение частоты логов (шаг 125)', () => {
  test('первая строка ключа — сразу, повторы в окне не пишутся', () => {
    const { log, lines, at } = setup();
    log.warn('missingPhoto', 'a');
    at(10_000);
    log.warn('missingPhoto', 'b');
    log.warn('missingPhoto', 'c');
    expect(lines.map((line) => line.message)).toEqual(['a']);
  });

  test('после окна строка выходит и говорит, сколько было придержано', () => {
    const { log, lines, at } = setup();
    log.warn('k', 'first');
    at(1_000);
    log.warn('k', 'held');
    log.warn('k', 'held');
    at(120_000);
    log.warn('k', 'again');
    expect(lines.map((line) => line.message)).toEqual(['first', 'again (2 more like this in the last 2 min not logged)']);
  });

  test('без придержанных — строка без приписки', () => {
    const { log, lines, at } = setup();
    log.warn('k', 'first');
    at(60_000);
    log.warn('k', 'second');
    expect(lines.map((line) => line.message)).toEqual(['first', 'second']);
  });

  test('ключи независимы; error передаёт стек', () => {
    const { log, lines } = setup();
    log.error('job', 'stream failed', 'STACK');
    log.error('job', 'stream failed', 'STACK');
    log.warn('other', 'x');
    expect(lines).toEqual([
      { level: 'error', message: 'stream failed', stack: 'STACK' },
      { level: 'warn', message: 'x' },
    ]);
  });
});
