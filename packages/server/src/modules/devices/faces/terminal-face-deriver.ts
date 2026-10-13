import { writeFile } from 'node:fs/promises';
import { Logger } from '@nestjs/common';
import { PHOTO_MAX_PIXELS } from '@reflex/shared';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { imageErrorCode } from '../../personas/photo/photo-preview';
import { TERMINAL_FACE_PROFILE } from '../payload/card-face';

/** DI token of the deriver: tests put a fake here where the face's pixels do not matter (as PHOTO_PREVIEW_GENERATOR). */
export const TERMINAL_FACE_DERIVER = Symbol('TERMINAL_FACE_DERIVER');

/**
 * - `ok`       — `output` holds the JPEG, within the profile's bytes;
 * - `tooLarge` — even the last quality is over the budget;
 * - `failed`   — the decoder or the write failed.
 */
export type TerminalFaceDerivation = 'ok' | 'tooLarge' | 'failed';

/**
 * Makes the JPEG a terminal gets out of a photo (step 114; stage2 plan,
 * «Фото для терминала»). Throws nothing.
 */
export interface TerminalFaceDeriver {
  /** `false` — there is nothing to derive with: the caller sends the original if it can. */
  readonly available: boolean;
  derive(input: string, output: string): Promise<TerminalFaceDerivation>;
}

export type TerminalFaceProfile = {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxBytes: number;
  readonly qualities: readonly number[];
};

/**
 * The face via the built-in `Bun.Image` (ADR-0010): codecs inside Bun, the
 * work on Bun's thread pool, not the JS thread. The photo was checked by its
 * header when uploaded (≤ 25 Mpx); `maxPixels` refuses a bomb once more,
 * before any pixel buffer.
 *
 * - The original is decoded once: shrunk into the profile's box (shrink only;
 *   a JPEG is shrunk while decoded, M/8 IDCT) and turned by its EXIF
 *   orientation — a phone photo lying on its side is a face the terminal does
 *   not find. The result is kept in memory as an uncompressed PNG, ~1 MB.
 * - Each quality of the profile is encoded from that PNG until the file fits:
 *   JPEG from lossless pixels, not from the previous JPEG, and no
 *   intermediate file on the SD card.
 * - The output carries no metadata: the terminal needs pixels, not the
 *   camera's GPS.
 *
 * The caller holds the image semaphore (1 at a time, plan, «Семафоры»): the
 * decode is CPU- and memory-heavy on a Pi.
 */
export class BunTerminalFaceDeriver implements TerminalFaceDeriver {
  private readonly logger = new Logger(BunTerminalFaceDeriver.name);
  /** Lines that repeat per round or tick (step 125). */
  private readonly throttled = new ThrottledLog(this.logger);
  readonly available = true;

  constructor(private readonly profile: TerminalFaceProfile = TERMINAL_FACE_PROFILE) {}

  async derive(input: string, output: string): Promise<TerminalFaceDerivation> {
    try {
      const pixels = await new Bun.Image(Bun.file(input), { maxPixels: PHOTO_MAX_PIXELS })
        .resize(this.profile.maxWidth, this.profile.maxHeight, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 0 })
        .bytes();
      for (const quality of this.profile.qualities) {
        const jpeg = await new Bun.Image(pixels).jpeg({ quality }).bytes();
        if (jpeg.byteLength <= this.profile.maxBytes) {
          await writeFile(output, jpeg);
          return 'ok';
        }
      }
      return 'tooLarge';
    } catch (error) {
      // The decoder's code; nothing of the file is in it.
      this.throttled.warn('failed', `Terminal face not derived: ${imageErrorCode(error)}`);
      return 'failed';
    }
  }
}
