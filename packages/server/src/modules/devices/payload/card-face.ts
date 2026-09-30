import { cardNumberSchema } from '@reflex/shared';

/**
 * Cards and the face record of a person (step 107; ADR-0011, items 15–16;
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
