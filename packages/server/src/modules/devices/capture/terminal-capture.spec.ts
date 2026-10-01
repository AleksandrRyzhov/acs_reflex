import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IsapiResponse, detectFormat } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { parseXml } from '../isapi/xml';
import { captureFaceBody, capturedCardOf, capturedFaceOf } from './terminal-capture';

// Samples captured from the live terminal on step 85 (docs/iflow/recon/…).
const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string) => readFileSync(fileURLToPath(new URL(path, RECON)));
const enc = new TextEncoder();
const BOUNDARY = 'MIME_boundary';

function response(body: Uint8Array, contentType: string, method: 'GET' | 'POST' = 'POST'): IsapiResponse {
  const format = detectFormat(body);
  const json = format === 'json' ? (JSON.parse(new TextDecoder().decode(body)) as unknown) : undefined;
  return new IsapiResponse(method, '/ISAPI/x', 200, new Headers({ 'Content-Type': contentType }), body, format, false, json, undefined);
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** The shape of capture-face.log.md: an envelope part, then the XML and the picture. */
function faceAnswer(picture: Uint8Array, type = 'image/jpeg'): Uint8Array {
  const xml = sample('capture/face-part-2.xml').subarray(0, -2);
  return concat([
    enc.encode(`--${BOUNDARY}\r\nContent-Type: multipart/form-data; boundary=${BOUNDARY}\r\nContent-Length: 10973\r\n\r\n`),
    enc.encode(`--${BOUNDARY}\r\nContent-Type: application/xml; charset="UTF-8"\r\nContent-Length: ${xml.length}\r\n\r\n`),
    xml,
    enc.encode(
      `\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="FaceData"; filename="FaceData.jpg"\r\nContent-Type: ${type}\r\nContent-Length: ${picture.length}\r\n\r\n`,
    ),
    picture,
    enc.encode(`\r\n--${BOUNDARY}--\r\n`),
  ]);
}

const MULTIPART = `multipart/form-data;boundary=${BOUNDARY}`;
const JPEG = concat([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), enc.encode(`\r\n--${BOUNDARY}\r\n`), new Uint8Array(10_000).fill(7)]);

const badResponse = (call: () => unknown) => {
  try {
    call();
  } catch (error) {
    expect(error).toBeInstanceOf(IsapiError);
    expect((error as IsapiError).kind).toBe('badResponse');
    return;
  }
  throw new Error('expected a badResponse');
};

describe('Снятие лица (recon В16)', () => {
  it('запрос — CaptureFaceDataCond с dataType=binary, как снимала разведка', () => {
    const root = parseXml(captureFaceBody());
    expect(root.name).toBe('CaptureFaceDataCond');
    expect(root.childText('dataType')).toBe('binary');
    expect(root.childText('captureInfrared')).toBe('false');
  });

  it('ответ терминала: из конверта достаётся JPEG байт в байт, граница внутри картинки его не режет', () => {
    expect(capturedFaceOf(response(faceAnswer(JPEG), MULTIPART))).toEqual(JPEG);
  });

  it('ответ без картинки, не JPEG или не multipart — badResponse', () => {
    badResponse(() => capturedFaceOf(response(faceAnswer(new Uint8Array([1, 2, 3])), MULTIPART)));
    badResponse(() => capturedFaceOf(response(faceAnswer(JPEG, 'image/png'), MULTIPART)));
    badResponse(() => capturedFaceOf(response(faceAnswer(JPEG), 'application/xml')));
    badResponse(() => capturedFaceOf(response(enc.encode('x'.repeat(100_000)), MULTIPART)));
  });

  it('картинка больше предела не буферизуется — badResponse', () => {
    const huge = concat([new Uint8Array([0xff, 0xd8]), new Uint8Array(600 * 1024)]);
    badResponse(() => capturedFaceOf(response(faceAnswer(huge), MULTIPART)));
  });
});

describe('Снятие карты (recon В9)', () => {
  it('номер — строкой, как в ответе терминала', () => {
    expect(capturedCardOf(response(sample('capture/card.json'), 'application/json', 'GET'))).toBe('0555084040');
  });

  it('нет номера или не строка — badResponse', () => {
    badResponse(() => capturedCardOf(response(enc.encode('{"CardInfo":{}}'), 'application/json', 'GET')));
    badResponse(() => capturedCardOf(response(enc.encode('{"CardInfo":{"cardNo":555}}'), 'application/json', 'GET')));
    badResponse(() => capturedCardOf(response(enc.encode('{"CardInfo":{"cardNo":"  "}}'), 'application/json', 'GET')));
  });
});
