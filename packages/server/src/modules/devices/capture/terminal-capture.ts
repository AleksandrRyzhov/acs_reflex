/**
 * Pure part of the terminal capture (step 124; stage2 plan, «Снятие фото и
 * карты терминалом»): the ISAPI requests and the reading of their answers,
 * no I/O.
 *
 * Both are synchronous on F-KD-3323PMC (ADR-0011, п. 21): the terminal holds
 * the request until a face is in front of the camera (~15 s window, then 400
 * `captureTimeout`) or a card is presented.
 */
import type { IsapiResponse } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { multipartBoundary, parseMultipart, type MultipartPartHead } from '../isapi/multipart';
import { el, serializeXml } from '../isapi/xml';

/** XML only (recon В1: `CaptureFaceData` ignores `?format=json`). */
export const CAPTURE_FACE_PATH = '/ISAPI/AccessControl/CaptureFaceData';

/** JSON only (recon В1); answers `{ CardInfo: { cardNo } }` (recon `capture/card.json`). */
export const CAPTURE_CARD_PATH = '/ISAPI/AccessControl/CaptureCardInfo?format=json';

/**
 * A captured face is ~11 KB at 352×432 (recon В16). The bound is for a
 * firmware that sends something else: past it the answer is not a face we
 * can use, and it is not buffered.
 */
export const CAPTURED_FACE_MAX_BYTES = 512 * 1024;

/**
 * `dataType=binary` — the picture in the answer itself, not a `faceDataUrl`
 * to fetch afterwards; visible light only (`captureInfrared=false`). The body
 * recon captured with.
 */
export function captureFaceBody(): string {
  return serializeXml(
    el('CaptureFaceDataCond', [el('captureInfrared', 'false'), el('dataType', 'binary')], [
      { name: 'version', value: '2.0' },
      { name: 'xmlns', value: 'http://www.isapi.org/ver20/XMLSchema' },
    ]),
  );
}

/**
 * The JPEG of a `CaptureFaceData` answer: multipart, an XML part with
 * `captureProgress=100` and the `FaceData.jpg` part (recon
 * `capture-face.log.md`). Anything else — no picture, not a JPEG, over the
 * bound — is `badResponse`: the terminal answered, but not with a face.
 */
export function capturedFaceOf(response: IsapiResponse): Uint8Array {
  const bad = (): IsapiError =>
    new IsapiError({ kind: 'badResponse', errorClass: 'device', method: response.method, path: response.path, httpStatus: response.httpStatus });

  const boundary = multipartBoundary(response.headers.get('content-type'));
  if (boundary === undefined) throw bad();
  let picture: Uint8Array | null = null;
  try {
    const parts = parseMultipart(response.body, {
      boundary,
      keep: isPicture,
      limits: { maxPartBytes: CAPTURED_FACE_MAX_BYTES },
    });
    picture = parts.find((part) => isPicture(part) && part.body !== null)?.body ?? null;
  } catch {
    // MultipartError: not multipart at all. Its message holds no body, but
    // `bad()` says the same and keeps the error free of the parser's details.
    throw bad();
  }
  if (picture === null || !isJpeg(picture)) throw bad();
  return picture;
}

/**
 * The card number of a `CaptureCardInfo` answer, as the terminal gives it:
 * a string whose leading zeros matter (recon В9) — never a number.
 */
export function capturedCardOf(response: IsapiResponse): string {
  const cardNo = response.json<{ CardInfo?: { cardNo?: unknown } }>().CardInfo?.cardNo;
  if (typeof cardNo !== 'string' || cardNo.trim() === '') {
    throw new IsapiError({ kind: 'badResponse', errorClass: 'device', method: response.method, path: response.path, httpStatus: response.httpStatus });
  }
  return cardNo.trim();
}

function isPicture(part: MultipartPartHead): boolean {
  return part.contentType === 'image/jpeg';
}

/** SOI marker: what the photo upload checks first too (persona photos, step 68). */
function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
}
