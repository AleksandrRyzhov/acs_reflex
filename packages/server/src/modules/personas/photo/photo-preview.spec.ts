import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VipsPreviewGenerator } from './photo-preview';

/**
 * Вместо vipsthumbnail запускается сам Bun: первым аргументом генератор
 * передаёт `input`, и Bun исполняет его как скрипт. Так проверяются ветки
 * «ошибка» и «таймаут» без установленного vips.
 */
describe('VipsPreviewGenerator', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reflex-preview-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function script(name: string, source: string): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, source);
    return path;
  }

  it('утилиты нет → false, без запуска процесса', async () => {
    const generator = new VipsPreviewGenerator(null);
    expect(generator.available).toBe(false);
    expect(await generator.generate('in.jpg', 'out.jpg')).toBe(false);
  });

  it('процесс завершился с кодом 0 → true', async () => {
    const generator = new VipsPreviewGenerator(process.execPath);
    expect(await generator.generate(await script('ok.js', 'process.exit(0)'), join(dir, 'out.jpg'))).toBe(true);
  });

  it('ненулевой код выхода → false, а не исключение', async () => {
    const generator = new VipsPreviewGenerator(process.execPath);
    const failing = await script('fail.js', 'console.error("VipsJpeg: premature end"); process.exit(1)');
    expect(await generator.generate(failing, join(dir, 'out.jpg'))).toBe(false);
  });

  it('таймаут → процесс убит, false', async () => {
    const generator = new VipsPreviewGenerator(process.execPath, 300);
    const hanging = await script('hang.js', 'setInterval(() => {}, 1000)');

    const started = performance.now();
    expect(await generator.generate(hanging, join(dir, 'out.jpg'))).toBe(false);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('исполняемого файла нет на диске → false', async () => {
    const generator = new VipsPreviewGenerator(join(dir, 'no-such-vipsthumbnail'));
    expect(await generator.generate('in.jpg', 'out.jpg')).toBe(false);
  });
});
