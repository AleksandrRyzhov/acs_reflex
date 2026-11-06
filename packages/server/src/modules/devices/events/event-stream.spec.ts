import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MultipartPart } from '../isapi/multipart';
import { parseXml } from '../isapi/xml';
import { parseStreamPart, subscribeEventBody } from './event-stream';

// Stream parts captured from the live terminal on step 85 (recon В5).
const STREAM = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/stream');

function part(body: Uint8Array | null, contentType = 'application/json'): MultipartPart {
  return { headers: {}, contentType, name: undefined, filename: undefined, contentLength: body?.length, size: body?.length ?? 0, body, skipped: null };
}
const recorded = (file: string) => part(readFileSync(join(STREAM, file)));
// Кнопка «Центр» на живом терминале (шаг 173, Д2–Д3).
const INTERCOM = join(STREAM, '../intercom');
const intercom = (file: string) => part(readFileSync(join(INTERCOM, file)));

describe('поток событий терминала: смысл части', () => {
  test('первая часть — ответ на подписку (XML): не сигнал', () => {
    expect(parseStreamPart(recorded('subscribe-part-001.xml'))).toEqual({ kind: 'other' });
  });

  test('событие контроллера — сигнал с номером в журнале, кодом и временем устройства', () => {
    // 3/0x7a serialNo 1158 — досланное при подключении (currentEvent: false), тоже сигнал.
    expect(parseStreamPart(recorded('subscribe-part-002.json'))).toEqual({
      kind: 'event',
      serialNo: 1158n,
      major: 3,
      minor: 0x7a,
      time: '2026-09-28T00:24:03+03:00',
    });
  });

  test('кадр прохода (image/jpeg после события) — кадр; не JPEG по содержимому — прочее', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    expect(parseStreamPart(part(jpeg, 'image/jpeg'))).toEqual({ kind: 'picture', jpeg });
    expect(parseStreamPart(part(new TextEncoder().encode('not a picture'), 'image/jpeg'))).toEqual({ kind: 'other' });
  });

  test('heartbeat терминала — с временем его часов', () => {
    expect(parseStreamPart(recorded('subscribe-part-041.json'))).toEqual({ kind: 'heartbeat', time: '2026-09-28T00:25:38+03:00' });
  });

  test('каждая записанная часть потока разбирается: события — с номером, остальное — heartbeat или прочее', () => {
    const files = readdirSync(STREAM).filter((name) => /^(subscribe|alert)-part-\d+\.json$/.test(name));
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const message = parseStreamPart(recorded(file));
      expect(message.kind).not.toBe('other');
      if (message.kind === 'event') expect(message.serialNo).not.toBeNull();
    }
  });

  test('voiceTalkEvent «Центра» — сигнал вызова, не событие журнала: request и cancel образцов разведки', () => {
    expect(parseStreamPart(intercom('call/stream-part-004.json'))).toEqual({ kind: 'call', cmdType: 'request', current: true });
    expect(parseStreamPart(intercom('call-no-answer/stream-part-006.json'))).toEqual({ kind: 'call', cmdType: 'cancel', current: true });
    // Строка журнала 5/0x33 после request — обычное событие с номером.
    expect(parseStreamPart(intercom('call/stream-part-005.json'))).toMatchObject({ kind: 'event', serialNo: 5833n, major: 5, minor: 0x33 });
  });

  test('voiceTalkEvent: досланный — current false, без поля — null; чужая цель, команда или форма — прочее', () => {
    const enc = new TextEncoder();
    const talk = (event: unknown) => part(enc.encode(JSON.stringify({ eventType: 'voiceTalkEvent', VoiceTalkEvent: event })));
    const center = { communityNumber: '0', unitType: 'center', callType: 'voice' };
    expect(parseStreamPart(talk({ cmdType: 'request', target: center, currentEvent: false }))).toEqual({ kind: 'call', cmdType: 'request', current: false });
    expect(parseStreamPart(talk({ cmdType: 'cancel', target: center }))).toEqual({ kind: 'call', cmdType: 'cancel', current: null });
    expect(parseStreamPart(talk({ cmdType: 'request', target: { ...center, unitType: 'room' } }))).toEqual({ kind: 'other' });
    expect(parseStreamPart(talk({ cmdType: 'answer', target: center }))).toEqual({ kind: 'other' });
    expect(parseStreamPart(talk({ cmdType: 'request' }))).toEqual({ kind: 'other' });
    expect(parseStreamPart(talk('broken'))).toEqual({ kind: 'other' });
  });

  test('непригодное — не сигнал и не ошибка: непрочитанная бинарная часть, битый JSON, чужой тип события', () => {
    const enc = new TextEncoder();
    expect(parseStreamPart(part(null, 'image/jpeg'))).toEqual({ kind: 'other' });
    expect(parseStreamPart(part(enc.encode('{"eventType": "AccessControllerEvent", ')))).toEqual({ kind: 'other' });
    expect(parseStreamPart(part(enc.encode('{"eventType": "LocalUserChange"}')))).toEqual({ kind: 'other' });
    expect(parseStreamPart(part(enc.encode('[1, 2]')))).toEqual({ kind: 'other' });
  });

  test('событие без читаемого номера, кода или времени — всё равно сигнал, нечитаемое — null', () => {
    const enc = new TextEncoder();
    const body = (serialNo: unknown, extra: Record<string, unknown> = {}) =>
      part(enc.encode(JSON.stringify({ eventType: 'AccessControllerEvent', AccessControllerEvent: { serialNo, ...extra } })));
    const empty = { major: null, minor: null, time: null };
    expect(parseStreamPart(body('x'))).toEqual({ kind: 'event', serialNo: null, ...empty });
    expect(parseStreamPart(body(0))).toEqual({ kind: 'event', serialNo: null, ...empty });
    expect(parseStreamPart(body('42'))).toEqual({ kind: 'event', serialNo: 42n, ...empty });
    expect(parseStreamPart(body(42, { majorEventType: 5, subEventType: 99999 }))).toEqual({
      kind: 'event',
      serialNo: 42n,
      major: 5,
      minor: null,
      time: null,
    });
  });
});

describe('тело подписки', () => {
  test('heartbeat, channelMode и eventMode — без них терминал отвечает MessageParametersLack', () => {
    const root = parseXml(subscribeEventBody(10));
    expect(root.name).toBe('SubscribeEvent');
    expect(root.childText('heartbeat')).toBe('10');
    expect(root.childText('channelMode')).toBe('all');
    expect(root.childText('eventMode')).toBe('all');
  });
});
