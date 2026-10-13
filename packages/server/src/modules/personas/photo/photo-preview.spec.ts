import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasExif, jpegClaiming, testImage } from '../../../testing/decodable-images';
import { BunPreviewGenerator } from './photo-preview';

/** Настоящие картинки через Bun.Image — внешней утилиты нет, подменять нечего. */
describe('BunPreviewGenerator', () => {
  let dir: string;
  const generator = new BunPreviewGenerator();

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reflex-preview-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function input(name: string, bytes: Uint8Array): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  }

  async function exists(path: string): Promise<boolean> {
    return access(path).then(
      () => true,
      () => false,
    );
  }

  it('доступен всегда — утилита не нужна', () => {
    expect(generator.available).toBe(true);
  });

  it('JPEG вписан в 256×256, повёрнут по EXIF, без метаданных', async () => {
    // Orientation 6 — снято «на боку»: 400×300 в файле, 300×400 на экране.
    const source = await input('rotated.jpg', await testImage(400, 300, 'jpeg', { orientation: 6 }));
    const output = join(dir, 'rotated.thumb.jpg');

    expect(await generator.generate(source, output)).toBe(true);

    const preview = await Bun.file(output).bytes();
    expect(await new Bun.Image(preview).metadata()).toEqual({ width: 192, height: 256, format: 'jpeg' });
    expect(hasExif(preview)).toBe(false);
  });

  it('PNG → превью в JPEG', async () => {
    const source = await input('photo.png', await testImage(600, 300, 'png'));
    const output = join(dir, 'png.thumb.jpg');

    expect(await generator.generate(source, output)).toBe(true);
    expect(await new Bun.Image(Bun.file(output)).metadata()).toEqual({ width: 256, height: 128, format: 'jpeg' });
  });

  it('маленькое фото не увеличивается', async () => {
    const source = await input('small.jpg', await testImage(120, 100, 'jpeg'));
    const output = join(dir, 'small.thumb.jpg');

    expect(await generator.generate(source, output)).toBe(true);
    expect(await new Bun.Image(Bun.file(output)).metadata()).toMatchObject({ width: 120, height: 100 });
  });

  it('битый файл → false, а не исключение; превью нет', async () => {
    const whole = await testImage(400, 300, 'jpeg');
    const source = await input('broken.jpg', whole.subarray(0, 200));
    const output = join(dir, 'broken.thumb.jpg');

    expect(await generator.generate(source, output)).toBe(false);
    expect(await exists(output)).toBe(false);
  });

  it('заголовок больше 25 Мп → false: декодер отказывает до выделения памяти', async () => {
    const source = await input('bomb.jpg', await jpegClaiming(30_000, 30_000));
    expect(await generator.generate(source, join(dir, 'bomb.thumb.jpg'))).toBe(false);
  });

  it('файла нет на диске → false', async () => {
    expect(await generator.generate(join(dir, 'no-such.jpg'), join(dir, 'none.thumb.jpg'))).toBe(false);
  });
});
