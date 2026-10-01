import { describe, expect, it } from 'bun:test';
import { parseXml } from '../isapi/xml';
import { doorControlBody } from './door-control';

describe('doorControlBody', () => {
  it('наши команды — в команды терминала из его списка (open, close, alwaysOpen, alwaysClose)', () => {
    const cmd = (body: string) => parseXml(body).childText('cmd');
    expect(cmd(doorControlBody('open'))).toBe('open');
    expect(cmd(doorControlBody('holdOpen'))).toBe('alwaysOpen');
    expect(cmd(doorControlBody('holdClosed'))).toBe('alwaysClose');
    // «Обычный режим» — close: в ISAPI он снимает удержание (door-control.ts).
    expect(cmd(doorControlBody('normal'))).toBe('close');
  });

  it('тело — RemoteControlDoor той же формы, которой разведка открывала дверь', () => {
    const root = parseXml(doorControlBody('open'));
    expect(root.name).toBe('RemoteControlDoor');
    expect(root.attribute('version')).toBe('2.0');
    expect(root.attribute('xmlns')).toBe('http://www.isapi.org/ver20/XMLSchema');
  });
});
