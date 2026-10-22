import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { AppConfigService } from '../../../config/app-config.service';
import type { TerminalPhoto } from '../../personas/personas.repository';
import { photoRelativePath, terminalFaceRelativePath } from '../../personas/photo/photo-storage';
import { TERMINAL_FACE_PROFILE } from '../payload/card-face';
import { FACE_PROFILE_VERSION } from '../payload/payload-versions';
import { DeviceSemaphores } from '../runtime/semaphore';
import { TERMINAL_FACE_DERIVER, type TerminalFaceDeriver } from './terminal-face-deriver';

/** Лицо делается из одного файла: что о нём говорили терминалы — забота сверки. */
type PhotoFile = Pick<TerminalPhoto, 'sha256' | 'mimeType'>;

/**
 * - `needsVips` — the deriver is not available (`available = false`; the
 *   built-in Bun.Image always is, a test fake may not be), and the original is
 *   not a JPEG within the limit: nothing can be sent as it is;
 * - `unusable`  — the photo could not be made into a JPEG within the limit
 *   (the decoder failed, even the last quality is too large, the device's own limit
 *   is below the derived file), or its file is gone from the disk.
 */
export type TerminalFaceUnavailableReason = 'needsVips' | 'unusable';

/**
 * A face that cannot go to the terminal. A `RangeError`, as the refusals of
 * the payload builders: class a of the sync (`failureAction`) — the same photo
 * would fail the same way, so it waits at the (device, person) pair until the
 * photo or the person changes. The rest of the person still goes.
 */
export class TerminalFaceUnavailable extends RangeError {
  constructor(
    readonly reason: TerminalFaceUnavailableReason,
    /** The limit it was held to — for the operator's message. */
    readonly maxBytes: number,
  ) {
    super(`terminal face unavailable: ${reason}`);
    this.name = 'TerminalFaceUnavailable';
  }
}

/**
 * The JPEG a terminal gets for a photo (step 114; stage2 plan, «Фото для
 * терминала»; ADR-0019, «Лица»).
 *
 * - Derived once per photo and profile: cached next to the original
 *   (`<sha>.terminal.vN.jpg`, `terminalFaceRelativePath`); 40 terminals get
 *   the same file, and a photo two people share is derived once.
 *   `PhotoStorage.remove()` removes it with the photo.
 * - Derived under the image semaphore (1 on a Pi): decoding is heavy, and a
 *   round of another device waiting for it is a round that sends nothing
 *   meanwhile, not one that runs two decoders at once.
 * - No deriver — the original goes if it is a JPEG within the limit (a photo
 *   from the terminal's own capture is ~11 KB), else `needsVips`.
 *
 * A photo removed while its face is being derived may leave the cached face
 * behind (removal lists the files before the derivation renames its own): a
 * few KB under a name nothing points at, that the next upload of the same
 * photo reuses.
 */
@Injectable()
export class TerminalFaces {
  private readonly logger = new Logger(TerminalFaces.name);
  /** Lines that repeat per round or tick (step 125). */
  private readonly throttled = new ThrottledLog(this.logger);
  private readonly root: string;

  constructor(
    config: AppConfigService,
    @Inject(TERMINAL_FACE_DERIVER) private readonly deriver: TerminalFaceDeriver,
    private readonly semaphores: DeviceSemaphores,
  ) {
    this.root = config.photoStorageDir;
  }

  /**
   * @param deviceMaxBytes the device's limit (`device_capabilities.face_max_bytes`);
   *   `null` — not reported: the profile's budget holds (TERMINAL_FACE_PROFILE).
   * @throws TerminalFaceUnavailable
   */
  async jpegOf(photo: PhotoFile, deviceMaxBytes: number | null): Promise<Uint8Array> {
    const limit = Math.min(TERMINAL_FACE_PROFILE.maxBytes, deviceMaxBytes ?? Number.POSITIVE_INFINITY);
    const jpeg = (await this.cached(photo.sha256)) ?? (await this.semaphores.image.use(() => this.derive(photo, limit)));
    if (jpeg.byteLength > limit) throw new TerminalFaceUnavailable('unusable', limit);
    return jpeg;
  }

  private async derive(photo: PhotoFile, limit: number): Promise<Uint8Array> {
    // Another round may have made it while this one waited for the semaphore.
    const cached = await this.cached(photo.sha256);
    if (cached) return cached;

    const original = join(this.root, photoRelativePath(photo.sha256, { mime: photo.mimeType }));
    let originalBytes: number;
    try {
      originalBytes = (await stat(original)).size;
    } catch {
      // The row points at nothing — a restore without the photo directory (ADR-0010, «Резервная копия»).
      this.throttled.warn('missingPhoto', `Photo file ${photo.sha256} is missing on disk — its face is not sent`);
      throw new TerminalFaceUnavailable('unusable', limit);
    }

    if (!this.deriver.available) {
      if (photo.mimeType === 'image/jpeg' && originalBytes <= limit) return new Uint8Array(await readFile(original));
      throw new TerminalFaceUnavailable('needsVips', limit);
    }

    const target = this.cachePath(photo.sha256);
    // Renamed into place when done — a derivation cut short leaves no
    // half-file under the name.
    const temp = `${target}.${randomUUID()}.tmp.jpg`;
    try {
      await mkdir(dirname(target), { recursive: true });
      const result = await this.deriver.derive(original, temp);
      if (result !== 'ok') throw new TerminalFaceUnavailable('unusable', limit);
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
    return new Uint8Array(await readFile(target));
  }

  private async cached(sha256: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.cachePath(sha256)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  private cachePath(sha256: string): string {
    return join(this.root, terminalFaceRelativePath(sha256, FACE_PROFILE_VERSION));
  }
}
