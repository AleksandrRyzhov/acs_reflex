import { describe, expect, it } from 'bun:test';
import type { IncomingHttpHeaders } from 'node:http';
import { Readable } from 'node:stream';
import { expectAppException } from '../../testing/expect-app-exception';
import { readRawBody, type RawBodyRequest } from './read-raw-body';

function request(chunks: Uint8Array[], headers: IncomingHttpHeaders = {}): RawBodyRequest & { pulled: number } {
  let pulled = 0;
  const stream = new Readable({
    read() {
      const chunk = chunks[pulled];
      pulled++;
      this.push(chunk ? Buffer.from(chunk) : null);
    },
  });
  return Object.assign(stream, {
    headers,
    get pulled() {
      return pulled;
    },
  });
}

const bytes = (length: number, fill = 1) => new Uint8Array(length).fill(fill);

describe('readRawBody', () => {
  it('склеивает куски тела', async () => {
    const body = await readRawBody(request([bytes(3, 1), bytes(2, 2)]), 10);
    expect([...body]).toEqual([1, 1, 1, 2, 2]);
  });

  it('ровно maxBytes — принимается', async () => {
    const body = await readRawBody(request([bytes(6), bytes(4)]), 10);
    expect(body.length).toBe(10);
  });

  it('Content-Length больше предела → photo.tooLarge без чтения тела', async () => {
    const req = request([bytes(5)], { 'content-length': String(6 * 1024 * 1024) });

    await expectAppException(readRawBody(req, 5 * 1024 * 1024), 'photo.tooLarge');
    expect(req.pulled).toBe(0);
  });

  it('Content-Length врёт — превышение ловится по фактическому потоку, чтение прерывается', async () => {
    const chunks = Array.from({ length: 100 }, () => bytes(4));
    const req = request(chunks, { 'content-length': '8' });

    await expectAppException(readRawBody(req, 10), 'photo.tooLarge');
    // Остаток тела не дочитывался: прервались на первом куске сверх предела
    // (плюс то, что поток успел буферизовать заранее).
    expect(req.pulled).toBeLessThan(10);
  });

  it('без Content-Length (chunked) — тоже по фактическому потоку', async () => {
    await expectAppException(readRawBody(request([bytes(6), bytes(6)]), 10), 'photo.tooLarge');
  });
});
