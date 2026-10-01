import { rename, rm, stat } from 'node:fs/promises';
import { Logger } from '@nestjs/common';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { TERMINAL_FACE_PROFILE } from '../payload/card-face';

/** DI token of the deriver: tests put a fake here, so as not to depend on `vips` on the machine (as PHOTO_PREVIEW_GENERATOR). */
export const TERMINAL_FACE_DERIVER = Symbol('TERMINAL_FACE_DERIVER');

/**
 * - `ok`       — `output` holds the JPEG, within the profile's bytes;
 * - `tooLarge` — even the last quality is over the budget;
 * - `failed`   — the process failed, was killed on timeout or did not start.
 */
export type TerminalFaceDerivation = 'ok' | 'tooLarge' | 'failed';

/**
 * Makes the JPEG a terminal gets out of a photo (step 114; stage2 plan,
 * «Фото для терминала»). Throws nothing.
 */
export interface TerminalFaceDeriver {
  /** `false` — there is nothing to derive with: the caller sends the original if it can. */
  readonly available: boolean;
  /** @param output ends in `.jpg`: vips picks the format by it. */
  derive(input: string, output: string): Promise<TerminalFaceDerivation>;
}

export type TerminalFaceProfile = {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxBytes: number;
  readonly qualities: readonly number[];
};

/**
 * One pass: a first photo of 25 Mpx is decoded on a Pi — seconds, not
 * milliseconds; the preview's 10 s (ADR-0010) would kill it half-way there.
 */
const DERIVE_TIMEOUT_MS = 30_000;

/**
 * The face via the external `vipsthumbnail` — for the reasons of the preview
 * (ADR-0010): not a native module in the server's process, and a decoder that
 * fails or hangs takes nothing down with it. The photo was checked by its
 * header when uploaded (≤ 25 Mpx), so no decompression bomb gets here.
 *
 * - The first pass shrinks the original into the profile's box (`>` —
 *   shrink only) and turns it by its EXIF orientation: `vipsthumbnail` does
 *   that by itself (libvips ≥ 8.8; `--no-rotate` would switch it off) — a
 *   phone photo lying on its side is a face the terminal does not find.
 *   `strip` drops the metadata: the terminal needs pixels, not the camera's
 *   GPS.
 * - Too many bytes — the next quality of the profile, from that first
 *   result, not from the original again: the box is done, and decoding
 *   480×640 costs nothing next to 25 Mpx.
 *
 * The caller holds the vips semaphore (1 at a time, plan, «Семафоры»): the
 * process is CPU- and memory-heavy on a Pi.
 */
export class VipsTerminalFaceDeriver implements TerminalFaceDeriver {
  private readonly logger = new Logger(VipsTerminalFaceDeriver.name);
  /** Lines that repeat per round or tick (step 125). */
  private readonly throttled = new ThrottledLog(this.logger);

  /**
   * @param command the executable and its leading arguments — for the unit
   *   test: a script under Bun in place of vips.
   */
  constructor(
    private readonly command: readonly string[] | null = which('vipsthumbnail'),
    private readonly profile: TerminalFaceProfile = TERMINAL_FACE_PROFILE,
    private readonly timeoutMs = DERIVE_TIMEOUT_MS,
  ) {
    if (!this.command) {
      this.logger.warn(
        `vipsthumbnail not found — terminals get original JPEG photos up to ${Math.floor(profile.maxBytes / 1024)} KB, other photos are not sent (ADR-0019)`,
      );
    }
  }

  get available(): boolean {
    return this.command !== null;
  }

  async derive(input: string, output: string): Promise<TerminalFaceDerivation> {
    if (!this.command) return 'failed';
    const [first, ...rest] = this.profile.qualities;
    if (first === undefined) return 'failed';
    const base = `${output}.base.jpg`;
    try {
      if (!(await this.run(input, base, first))) return 'failed';
      if ((await stat(base)).size <= this.profile.maxBytes) {
        await rename(base, output);
        return 'ok';
      }
      for (const quality of rest) {
        if (!(await this.run(base, output, quality))) return 'failed';
        if ((await stat(output)).size <= this.profile.maxBytes) return 'ok';
      }
      return 'tooLarge';
    } catch (error) {
      this.throttled.warn('failed', `Terminal face not derived: ${error instanceof Error ? error.message : String(error)}`);
      return 'failed';
    } finally {
      await rm(base, { force: true });
    }
  }

  private async run(input: string, output: string, quality: number): Promise<boolean> {
    const box = `${this.profile.maxWidth}x${this.profile.maxHeight}>`;
    try {
      const proc = Bun.spawn([...this.command!, input, '--size', box, '-o', `${output}[Q=${quality},strip]`], {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'pipe',
        timeout: this.timeoutMs,
        killSignal: 'SIGKILL',
      });
      const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
      if (proc.signalCode) {
        this.throttled.warn('killed', `vipsthumbnail killed (${proc.signalCode}) — terminal face not derived`);
        return false;
      }
      if (exitCode !== 0) {
        // The first line of stderr is the reason; nothing of the file is in it.
        this.throttled.warn('exited', `vipsthumbnail exited with ${exitCode}: ${firstLine(stderr)}`);
        return false;
      }
      return true;
    } catch (error) {
      this.throttled.warn('notStarted', `vipsthumbnail did not start: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
}

function which(name: string): string[] | null {
  const path = Bun.which(name);
  return path === null ? null : [path];
}

function firstLine(text: string): string {
  return (text.split('\n', 1)[0] ?? '').trim().slice(0, 200);
}
