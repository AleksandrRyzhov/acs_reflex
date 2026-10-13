import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasExif, jpegClaiming, testImage } from '../../../testing/decodable-images';
import { BunTerminalFaceDeriver, type TerminalFaceProfile } from './terminal-face-deriver';

/** Step 114. Real images through Bun.Image (as photo-preview.spec.ts). */
const PROFILE: TerminalFaceProfile = { maxWidth: 480, maxHeight: 640, maxBytes: 100 * 1024, qualities: [90, 80, 70, 60, 50, 40] };

describe('BunTerminalFaceDeriver', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reflex-terminal-face-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function input(name: string, bytes: Uint8Array): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  }

  /** JPEG size of `source` shrunk into the profile's box at `quality` — to pick budgets between the rungs. */
  async function sizeAt(source: string, quality: number): Promise<number> {
    const bytes = await new Bun.Image(Bun.file(source))
      .resize(PROFILE.maxWidth, PROFILE.maxHeight, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality })
      .bytes();
    return bytes.byteLength;
  }

  it('доступен всегда — утилита не нужна', () => {
    expect(new BunTerminalFaceDeriver(PROFILE).available).toBe(true);
  });

  it('фото «на боку» вписано в 480×640 только уменьшением, повёрнуто по EXIF, без метаданных', async () => {
    // Orientation 6: 1600×1200 in the file, 1200×1600 upright.
    const source = await input('rotated.jpg', await testImage(1600, 1200, 'jpeg', { orientation: 6 }));
    const output = join(dir, 'rotated.face.jpg');

    expect(await new BunTerminalFaceDeriver(PROFILE).derive(source, output)).toBe('ok');

    const face = await Bun.file(output).bytes();
    expect(await new Bun.Image(face).metadata()).toEqual({ width: 480, height: 640, format: 'jpeg' });
    expect(hasExif(face)).toBe(false);
  });

  it('PNG → JPEG; маленькое не увеличивается', async () => {
    const source = await input('small.png', await testImage(300, 200, 'png'));
    const output = join(dir, 'small.face.jpg');

    expect(await new BunTerminalFaceDeriver(PROFILE).derive(source, output)).toBe('ok');
    expect(await new Bun.Image(Bun.file(output)).metadata()).toEqual({ width: 300, height: 200, format: 'jpeg' });
  });

  it('не уложилось — следующее качество, пока не уложится в бюджет', async () => {
    const source = await input('noisy.png', await testImage(480, 640, 'png', { noise: true }));
    const [q90, q80, q70] = await Promise.all([sizeAt(source, 90), sizeAt(source, 80), sizeAt(source, 70)]);
    expect(q90).toBeGreaterThan(q80);
    expect(q80).toBeGreaterThan(q70);
    // The budget lets 70 through, not 80.
    const budget = Math.floor((q80 + q70) / 2);
    const output = join(dir, 'noisy.face.jpg');

    expect(await new BunTerminalFaceDeriver({ ...PROFILE, maxBytes: budget }).derive(source, output)).toBe('ok');

    const size = Bun.file(output).size;
    expect(size).toBeLessThanOrEqual(budget);
    expect(size).toBeGreaterThan(Math.floor(q70 * 0.9));
  });

  it('и последнее качество больше бюджета → tooLarge, файла нет', async () => {
    const source = await input('huge.png', await testImage(480, 640, 'png', { noise: true }));
    const output = join(dir, 'huge.face.jpg');

    expect(await new BunTerminalFaceDeriver({ ...PROFILE, maxBytes: 1_000 }).derive(source, output)).toBe('tooLarge');
    expect(
      await access(output).then(
        () => true,
        () => false,
      ),
    ).toBe(false);
  });

  it('битый файл → failed, а не исключение', async () => {
    const whole = await testImage(800, 600, 'jpeg');
    const source = await input('broken.jpg', whole.subarray(0, 200));
    expect(await new BunTerminalFaceDeriver(PROFILE).derive(source, join(dir, 'broken.face.jpg'))).toBe('failed');
  });

  it('заголовок больше 25 Мп → failed до выделения памяти', async () => {
    const source = await input('bomb.jpg', await jpegClaiming(30_000, 30_000));
    expect(await new BunTerminalFaceDeriver(PROFILE).derive(source, join(dir, 'bomb.face.jpg'))).toBe('failed');
  });

  it('файла нет на диске → failed', async () => {
    expect(await new BunTerminalFaceDeriver(PROFILE).derive(join(dir, 'no-such.jpg'), join(dir, 'missing.face.jpg'))).toBe('failed');
  });
});
