import { describe, expect, it } from 'bun:test';
import { encodeRtp, parseRtp } from './rtp';

/** Пакет RTP: фиксированный заголовок + `extra` (CSRC, расширение) + нагрузка + заполнение. */
function packet(options: {
  marker?: boolean;
  payloadType?: number;
  seq?: number;
  timestamp?: number;
  csrc?: number[];
  extensionWords?: number;
  payload?: number[];
  padding?: number;
}): Uint8Array {
  const csrc = options.csrc ?? [];
  const extension = options.extensionWords === undefined ? [] : [0xbe, 0xde, 0, options.extensionWords, ...Array<number>(options.extensionWords * 4).fill(7)];
  const payload = options.payload ?? [1, 2, 3];
  const padding = options.padding ? [...Array<number>(options.padding - 1).fill(0), options.padding] : [];
  const first = 0x80 | (options.padding ? 0x20 : 0) | (options.extensionWords === undefined ? 0 : 0x10) | csrc.length;
  const bytes = [first, (options.marker ? 0x80 : 0) | (options.payloadType ?? 96)];
  const seq = options.seq ?? 0x1234;
  const ts = options.timestamp ?? 0xfedcba98;
  bytes.push(seq >> 8, seq & 0xff, ts >>> 24, (ts >>> 16) & 0xff, (ts >>> 8) & 0xff, ts & 0xff, 0x7a, 0x2f, 0x52, 0xe3);
  for (const id of csrc) bytes.push(id >>> 24, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff);
  return Uint8Array.from([...bytes, ...extension, ...payload, ...padding]);
}

describe('encodeRtp', () => {
  it('собранный пакет разбирается тем же заголовком и нагрузкой', () => {
    const payload = Uint8Array.of(1, 2, 3, 4);
    const rtp = parseRtp(encodeRtp({ marker: true, payloadType: 0, sequence: 7, timestamp: 160, ssrc: 0x11, payload }))!;
    expect(rtp.marker).toBe(true);
    expect(rtp.payloadType).toBe(0);
    expect(rtp.sequence).toBe(7);
    expect(rtp.timestamp).toBe(160);
    expect(rtp.ssrc).toBe(0x11);
    expect([...rtp.payload]).toEqual([1, 2, 3, 4]);
  });
});

describe('parseRtp', () => {
  it('заголовок: marker, payload type, seq, метка без знака, ssrc', () => {
    const rtp = parseRtp(packet({ marker: true, payloadType: 0, seq: 65535, timestamp: 0xfedcba98 }))!;
    expect(rtp.marker).toBe(true);
    expect(rtp.payloadType).toBe(0);
    expect(rtp.sequence).toBe(65535);
    expect(rtp.timestamp).toBe(0xfedcba98);
    expect(rtp.ssrc).toBe(0x7a2f52e3);
    expect([...rtp.payload]).toEqual([1, 2, 3]);
  });

  it('CSRC и расширение пропускаются', () => {
    const rtp = parseRtp(packet({ csrc: [1, 2], extensionWords: 2, payload: [9, 8] }))!;
    expect(rtp.marker).toBe(false);
    expect([...rtp.payload]).toEqual([9, 8]);
  });

  it('заполнение отрезается по последнему байту', () => {
    expect([...parseRtp(packet({ payload: [5, 6, 7], padding: 4 }))!.payload]).toEqual([5, 6, 7]);
  });

  it('не RTP версии 2 и несходящиеся длины — null', () => {
    expect(parseRtp(new Uint8Array(11))).toBeNull();
    const v1 = packet({});
    v1[0] = 0x40;
    expect(parseRtp(v1)).toBeNull();
    // Расширение заявлено, а его заголовка нет.
    const cut = packet({ extensionWords: 1, payload: [] }).subarray(0, 14);
    expect(parseRtp(cut)).toBeNull();
    // Расширение длиннее пакета.
    const long = packet({ extensionWords: 1, payload: [] });
    long[15] = 9;
    expect(parseRtp(long)).toBeNull();
    // Заполнение нулевой длины и длиннее нагрузки.
    const zeroPadding = packet({ padding: 1 });
    zeroPadding[zeroPadding.length - 1] = 0;
    expect(parseRtp(zeroPadding)).toBeNull();
    const hugePadding = packet({ padding: 1 });
    hugePadding[hugePadding.length - 1] = 200;
    expect(parseRtp(hugePadding)).toBeNull();
  });
});
