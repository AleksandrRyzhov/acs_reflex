import { describe, expect, it } from 'bun:test';
import { expectRejects } from '../../../testing/expect-rejects';
import { MAX_RTSP_MESSAGE_BYTES, RtspError, RtspStreamParser, rtspHeader, withDeadline, type RtspResponse } from './rtsp-connection';

const encoder = new TextEncoder();

function frame(channel: number, payload: number[]): number[] {
  return [0x24, channel, payload.length >> 8, payload.length & 0xff, ...payload];
}

function response(lines: string[], body = ''): number[] {
  return [...encoder.encode(`${lines.join('\r\n')}\r\n\r\n${body}`)];
}

function parser() {
  const responses: RtspResponse[] = [];
  const frames: { channel: number; data: number[] }[] = [];
  const instance = new RtspStreamParser(
    (r) => responses.push(r),
    (channel, data) => frames.push({ channel, data: [...data] }),
  );
  return { responses, frames, push: (bytes: number[]) => instance.push(Uint8Array.from(bytes)) };
}

function protocolError(run: () => void): RtspError {
  let caught: unknown = null;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RtspError);
  expect((caught as RtspError).kind).toBe('protocol');
  return caught as RtspError;
}

describe('RtspStreamParser', () => {
  it('ответы и кадры $ вперемешку, куски разрезаны в любом месте', () => {
    const p = parser();
    const sdp = 'v=0\r\nm=video 0 RTP/AVP 96\r\n';
    const bytes = [
      ...frame(0, [1, 2, 3]),
      ...response(['RTSP/1.0 200 OK', 'CSeq: 3', 'Content-Length: ' + sdp.length, 'WWW-Authenticate: Digest a', 'www-authenticate: Basic b', 'bad line'], sdp),
      ...frame(2, []),
      ...frame(1, Array<number>(300).fill(9)),
      ...response(['RTSP/1.0 401 Unauthorized', 'CSeq: 4']),
    ];
    // По байту — самая злая нарезка.
    for (const byte of bytes) p.push([byte]);
    expect(p.frames.map((f) => ({ channel: f.channel, size: f.data.length }))).toEqual([
      { channel: 0, size: 3 },
      { channel: 2, size: 0 },
      { channel: 1, size: 300 },
    ]);
    expect(p.responses.map((r) => r.status)).toEqual([200, 401]);
    expect(p.responses[0]!.body).toBe(sdp);
    expect(rtspHeader(p.responses[0]!, 'CSeq')).toBe('3');
    expect(p.responses[0]!.headers.get('www-authenticate')).toEqual(['Digest a', 'Basic b']);
    expect(rtspHeader(p.responses[1]!, 'Session')).toBeUndefined();
  });

  it('кадр отдаётся копией: буфер чтения можно переиспользовать', () => {
    const frames: Uint8Array[] = [];
    const instance = new RtspStreamParser(
      () => undefined,
      (_channel, data) => frames.push(data),
    );
    const chunk = Buffer.from(frame(0, [5, 6, 7]));
    instance.push(chunk);
    chunk.fill(0);
    expect([...frames[0]!]).toEqual([5, 6, 7]);
  });

  it('мусор вместо $ и RTSP/ — ошибка протокола', () => {
    protocolError(() => parser().push([...encoder.encode('GARBAGE\r\n')]));
    protocolError(() => parser().push([...encoder.encode('RTSX')]));
    // Начало «RTS» — ещё не мусор, ждём продолжения.
    const p = parser();
    p.push([...encoder.encode('RTS')]);
    expect(p.responses).toHaveLength(0);
  });

  it('строка статуса не RTSP — ошибка протокола', () => {
    protocolError(() => parser().push(response(['RTSP/1.0 OK'])));
  });

  it('ответ больше предела — ошибка протокола, не рост буфера', () => {
    protocolError(() => parser().push(response(['RTSP/1.0 200 OK', `Content-Length: ${MAX_RTSP_MESSAGE_BYTES}`])));
    protocolError(() => parser().push(response(['RTSP/1.0 200 OK', 'Content-Length: -1'])));
    protocolError(() => parser().push([...encoder.encode('RTSP/1.0 200 OK\r\nX: '), ...Array<number>(MAX_RTSP_MESSAGE_BYTES).fill(0x61)]));
  });
});

describe('withDeadline', () => {
  it('успел — значение; не успел — ошибка таймаута; отказ — как есть', async () => {
    expect(await withDeadline(Promise.resolve(7), 1000, () => new Error('late'))).toBe(7);
    const late = await expectRejects(() => withDeadline(new Promise(() => undefined), 5, () => new RtspError('timeout', 'late')));
    expect((late as RtspError).kind).toBe('timeout');
    const failed = await expectRejects(() => withDeadline(Promise.reject(new Error('boom')), 1000, () => new Error('late')));
    expect((failed as Error).message).toBe('boom');
  });
});
