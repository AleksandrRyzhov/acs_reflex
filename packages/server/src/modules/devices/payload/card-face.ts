import { cardNumberSchema } from '@reflex/shared';

/**
 * Cards and the face of a person (steps 107, 114; ADR-0011, items 15–16;
 * ADR-0018). What is done with them — delete by employeeNo and write again,
 * the multipart with the JPEG — is the driver's (steps 113, 114).
 */

export interface TerminalCardInfo {
  readonly CardInfo: { readonly employeeNo: string; readonly cardNo: string; readonly cardType: 'normalCard' };
}

/**
 * One card. The number goes as it is stored: the number from the reader, from
 * a passage event and from `CardInfo` is the same string, leading zeros
 * included (recon В9) — no normalization. The terminal takes up to 20
 * characters, the system stores 1–20 digits (step 65); a number that is not
 * already in that form is a programming error, not something to fix here.
 */
export function buildCardInfo(employeeNo: string, cardNo: string): TerminalCardInfo {
  const parsed = cardNumberSchema.safeParse(cardNo);
  if (!parsed.success || parsed.data !== cardNo) throw new RangeError('cardNo is not a stored card number');
  return { CardInfo: { employeeNo, cardNo, cardType: 'normalCard' } };
}

/**
 * The `FaceDataRecord` part of the `FDSetUp` multipart. The visible-light
 * library (`blackFD`) — the one people are recognized by; the infrared one is
 * the terminal's own (recon В10). `FPID` is the employeeNo: that is how the
 * face is found and deleted later.
 *
 * @param fdid the library id on the device (`1` on F-KD-3323PMC); step 114
 *   finds or creates the library.
 */
export function buildFaceDataRecord(employeeNo: string, fdid: string): { faceLibType: 'blackFD'; FDID: string; FPID: string } {
  if (!/^\d+$/.test(fdid)) throw new RangeError('FDID must be a number');
  return { faceLibType: 'blackFD', FDID: fdid, FPID: employeeNo };
}

/**
 * The `FDSetUp` body (recon В10, `write.log.md`; the shape recon-write.ts sent
 * and the terminal took): `FaceDataRecord` as JSON, then the JPEG as `img`.
 *
 * The boundary is random and checked against the picture: a JPEG is
 * arbitrary bytes, and a boundary inside it would cut the picture short.
 */
export function faceSetUpBody(
  record: ReturnType<typeof buildFaceDataRecord>,
  jpeg: Uint8Array,
  boundaryOf: () => string = () => `reflex${crypto.randomUUID().replaceAll('-', '')}`,
): { readonly body: Uint8Array; readonly contentType: string } {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff) throw new RangeError('face must be a JPEG');
  const encoder = new TextEncoder();
  let boundary = boundaryOf();
  while (contains(jpeg, encoder.encode(boundary))) boundary = boundaryOf();
  const head = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n` +
      `${JSON.stringify(record)}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="img"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + jpeg.length + tail.length);
  body.set(head, 0);
  body.set(jpeg, head.length);
  body.set(tail, head.length + jpeg.length);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  const first = needle[0];
  outer: for (let at = haystack.indexOf(first!); at !== -1 && at + needle.length <= haystack.length; at = haystack.indexOf(first!, at + 1)) {
    for (let i = 1; i < needle.length; i++) if (haystack[at + i] !== needle[i]) continue outer;
    return true;
  }
  return false;
}

/**
 * The JPEG a terminal gets instead of the original photo (step 114; stage2
 * plan, «Фото для терминала»; ADR-0011, п. 16). Part of FACE_PROFILE_VERSION:
 * a change here re-sends every face, and the golden test holds it to that.
 *
 * - The box: recon had a 480×640 JPEG (29 KB) accepted for analysis; the
 *   terminal's own snapshot is 352×432 (~11 KB). A photo is only shrunk into
 *   it, never enlarged — upscaling adds bytes, not a face.
 * - `maxBytes` is OUR budget, not a guessed device limit: F-KD-3323PMC does
 *   not report one (`faceMaxBytes` is NULL); recon saw 29 KB accepted and
 *   381 KB cut off without an answer. A limit a device does report can only
 *   lower it.
 * - The qualities are tried in order until the file fits: a face needs
 *   features, not fidelity; at 480×640 even the last one is ~20 KB.
 */
export const TERMINAL_FACE_PROFILE = {
  maxWidth: 480,
  maxHeight: 640,
  maxBytes: 100 * 1024,
  qualities: [90, 80, 70, 60, 50, 40],
} as const;

/**
 * `face_key` of the applied state — the SQL of the reconcile builds the same
 * (`PersonasRepository.desiredTerminalStateSql`): the photo, and the profile
 * its JPEG was made by.
 */
export function terminalFaceKey(photoSha256: string, faceProfileVersion: number): string {
  return `${photoSha256}:${faceProfileVersion}`;
}
