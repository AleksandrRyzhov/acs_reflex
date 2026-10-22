import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../../../config/app-config.service';
import { expectRejects } from '../../../testing/expect-rejects';
import type { TerminalPhoto } from '../../personas/personas.repository';
import type { PhotoPreviewGenerator } from '../../personas/photo/photo-preview';
import { PhotoStorage } from '../../personas/photo/photo-storage';
import { FACE_PROFILE_VERSION } from '../payload/payload-versions';
import { DeviceSemaphores } from '../runtime/semaphore';
import type { TerminalFaceDerivation, TerminalFaceDeriver } from './terminal-face-deriver';
import { TerminalFaceUnavailable, TerminalFaces } from './terminal-faces';

/** Step 114: where the terminal's JPEG comes from — the cache, the deriver, the original. */

/** Writes `bytes` as the derived face, or answers `result` without a file. */
class FakeDeriver implements TerminalFaceDeriver {
  available = true;
  result: TerminalFaceDerivation = 'ok';
  bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3]);
  delayMs = 0;
  calls = 0;

  async derive(_input: string, output: string): Promise<TerminalFaceDerivation> {
    this.calls += 1;
    if (this.delayMs > 0) await Bun.sleep(this.delayMs);
    if (this.result === 'ok') await writeFile(output, this.bytes);
    return this.result;
  }
}

const JPEG_SHA = 'ab'.padEnd(64, '1');
const PNG_SHA = 'ab'.padEnd(64, '2');
const KB = 1024;

describe('TerminalFaces', () => {
  const roots: string[] = [];
  let root: string;
  let deriver: FakeDeriver;
  let faces: TerminalFaces;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'reflex-terminal-faces-'));
    roots.push(root);
    deriver = new FakeDeriver();
    faces = new TerminalFaces({ photoStorageDir: root } as AppConfigService, deriver, new DeviceSemaphores());
  });

  afterAll(async () => {
    await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  /** An original on disk, as PhotoStorage lays it out. */
  async function original(sha: string, extension: 'jpg' | 'png', bytes: Uint8Array): Promise<Pick<TerminalPhoto, 'sha256' | 'mimeType'>> {
    await mkdir(join(root, sha.slice(0, 2)), { recursive: true });
    await writeFile(join(root, sha.slice(0, 2), `${sha}.${extension}`), bytes);
    return { sha256: sha, mimeType: extension === 'jpg' ? 'image/jpeg' : 'image/png' };
  }

  const jpegOfSize = (size: number) => Uint8Array.from({ length: size }, (_, i) => [0xff, 0xd8, 0xff][i] ?? 0x20);
  const files = async () => (await readdir(join(root, 'ab'))).sort();

  it('производный JPEG делается один раз и лежит рядом с оригиналом под версией профиля', async () => {
    const photo = await original(JPEG_SHA, 'jpg', jpegOfSize(3 * 1024 * KB));

    expect(await faces.jpegOf(photo, null)).toEqual(deriver.bytes);
    expect(await faces.jpegOf(photo, null)).toEqual(deriver.bytes);

    expect(deriver.calls).toBe(1);
    expect(await files()).toEqual([`${JPEG_SHA}.jpg`, `${JPEG_SHA}.terminal.v${FACE_PROFILE_VERSION}.jpg`]);
  });

  it('два раунда за одним фото одновременно — деривер один раз (семафор и повторная проверка кэша)', async () => {
    const photo = await original(JPEG_SHA, 'jpg', jpegOfSize(KB));
    deriver.delayMs = 50;

    const [a, b] = await Promise.all([faces.jpegOf(photo, null), faces.jpegOf(photo, null)]);

    expect(a).toEqual(deriver.bytes);
    expect(b).toEqual(deriver.bytes);
    expect(deriver.calls).toBe(1);
  });

  it('деривер не справился — unusable, кэша нет, временный файл убран', async () => {
    const photo = await original(JPEG_SHA, 'jpg', jpegOfSize(KB));
    deriver.result = 'failed';

    const error = await expectRejects(() => faces.jpegOf(photo, null));

    expect(error).toBeInstanceOf(TerminalFaceUnavailable);
    expect(error).toMatchObject({ reason: 'unusable', maxBytes: 100 * KB });
    expect(await files()).toEqual([`${JPEG_SHA}.jpg`]);
  });

  it('лимит устройства ниже производного файла — unusable с лимитом устройства', async () => {
    const photo = await original(JPEG_SHA, 'jpg', jpegOfSize(KB));
    deriver.bytes = jpegOfSize(8 * KB);

    const error = await expectRejects(() => faces.jpegOf(photo, 4 * KB));

    expect(error).toMatchObject({ reason: 'unusable', maxBytes: 4 * KB });
  });

  it('файла фото нет на диске — unusable, деривер не зовётся', async () => {
    const error = await expectRejects(() => faces.jpegOf({ sha256: JPEG_SHA, mimeType: 'image/jpeg' }, null));
    expect(error).toMatchObject({ reason: 'unusable' });
    expect(deriver.calls).toBe(0);
  });

  describe('нет vips', () => {
    beforeEach(() => {
      deriver.available = false;
    });

    it('JPEG в пределах лимита уходит оригиналом, без кэша', async () => {
      const bytes = jpegOfSize(90 * KB);
      const photo = await original(JPEG_SHA, 'jpg', bytes);

      expect(await faces.jpegOf(photo, null)).toEqual(bytes);
      expect(await files()).toEqual([`${JPEG_SHA}.jpg`]);
    });

    it('JPEG больше лимита или PNG — needsVips', async () => {
      const big = await original(JPEG_SHA, 'jpg', jpegOfSize(100 * KB + 1));
      const png = await original(PNG_SHA, 'png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));

      expect(await expectRejects(() => faces.jpegOf(big, null))).toMatchObject({ reason: 'needsVips', maxBytes: 100 * KB });
      expect(await expectRejects(() => faces.jpegOf(png, null))).toMatchObject({ reason: 'needsVips' });
    });
  });

  it('удаление фото (PhotoStorage.remove) удаляет и лица для терминалов — всех версий, но не чужие', async () => {
    const photo = await original(JPEG_SHA, 'jpg', jpegOfSize(KB));
    await faces.jpegOf(photo, null);
    await writeFile(join(root, 'ab', `${JPEG_SHA}.terminal.v1.jpg`), 'old profile');
    await writeFile(join(root, 'ab', `${PNG_SHA}.terminal.v${FACE_PROFILE_VERSION}.jpg`), 'another photo');
    const preview: PhotoPreviewGenerator = { available: false, generate: async () => false };

    await new PhotoStorage({ photoStorageDir: root } as AppConfigService, preview).remove(JPEG_SHA);

    expect(await files()).toEqual([`${PNG_SHA}.terminal.v${FACE_PROFILE_VERSION}.jpg`]);
  });

  it('PhotoStorage.remove без каталога фото — не ошибка', async () => {
    const preview: PhotoPreviewGenerator = { available: false, generate: async () => false };
    await new PhotoStorage({ photoStorageDir: root } as AppConfigService, preview).remove('cd'.padEnd(64, '0'));
  });
});
