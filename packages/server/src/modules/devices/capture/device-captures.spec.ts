import { afterEach, describe, expect, it } from 'bun:test';
import { DeviceCaptures } from './device-captures';

/** Шаг 219 (ADR-0043): снятие в полёте и занятость терминала после брошенного снятия. */
describe('DeviceCaptures', () => {
  let captures: DeviceCaptures;

  afterEach(() => captures.onModuleDestroy());

  it('снятие идёт — второе: «уже снимает»; другое устройство не держит', () => {
    captures = new DeviceCaptures();
    const first = captures.begin('a');
    expect(first.kind).toBe('started');
    expect(captures.begin('a')).toEqual({ kind: 'inProgress' });
    expect(captures.begin('b').kind).toBe('started');
    expect(captures.isCapturing('a')).toBe(true);
  });

  it('ответ терминала — свободен сразу, onEnded один раз, повторный end ничего не делает', () => {
    captures = new DeviceCaptures();
    const ended: string[] = [];
    captures.onEnded((id) => ended.push(id));
    const begun = captures.begin('a');
    if (begun.kind !== 'started') throw new Error('not started');
    begun.end(Date.now());
    begun.end(Date.now() + 10_000);
    expect(captures.isCapturing('a')).toBe(false);
    expect(ended).toEqual(['a']);
    expect(captures.begin('a').kind).toBe('started');
  });

  it('брошенное снятие: терминал занят до срока — «занят ещё N мс», сверка держится, потом свободен и onEnded', async () => {
    captures = new DeviceCaptures();
    const ended: string[] = [];
    captures.onEnded((id) => ended.push(id));
    const begun = captures.begin('a');
    if (begun.kind !== 'started') throw new Error('not started');
    begun.end(Date.now() + 120);

    expect(captures.isCapturing('a')).toBe(true);
    const busy = captures.begin('a');
    expect(busy.kind).toBe('terminalBusy');
    if (busy.kind === 'terminalBusy') {
      expect(busy.remainingMs).toBeGreaterThan(0);
      expect(busy.remainingMs).toBeLessThanOrEqual(120);
    }
    expect(ended).toEqual([]);

    await Bun.sleep(180);
    expect(captures.isCapturing('a')).toBe(false);
    expect(ended).toEqual(['a']);
    expect(captures.begin('a').kind).toBe('started');
  });
});
