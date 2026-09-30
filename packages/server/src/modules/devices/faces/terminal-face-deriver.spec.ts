import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VipsTerminalFaceDeriver, type TerminalFaceProfile } from './terminal-face-deriver';

/**
 * Step 114. In place of vipsthumbnail — a script under Bun: it logs its
 * arguments and writes `Q × 1000` bytes to the file `-o` names, so the quality
 * loop is checked without vips on the machine (as photo-preview.spec.ts).
 */
const PROFILE: TerminalFaceProfile = { maxWidth: 480, maxHeight: 640, maxBytes: 55_000, qualities: [90, 80, 70, 60, 50, 40] };

describe('VipsTerminalFaceDeriver', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reflex-terminal-face-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A fake vipsthumbnail; `body` runs after the arguments are logged, with `out` and `quality` known. */
  async function fakeVips(name: string, body: string) {
    const log = join(dir, `${name}.log`);
    const script = join(dir, `${name}.js`);
    await writeFile(
      script,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const [, out, quality] = /^(.*)\\[Q=(\\d+),strip\\]$/.exec(args[args.indexOf('-o') + 1]);
${body}`,
    );
    const calls = async (): Promise<string[][]> =>
      (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as string[]);
    return { command: [process.execPath, script], calls };
  }

  const WRITE_Q_KB = 'fs.writeFileSync(out, Buffer.alloc(Number(quality) * 1000));';

  it('утилиты нет → available = false, derive — failed без запуска процесса', async () => {
    const deriver = new VipsTerminalFaceDeriver(null, PROFILE);
    expect(deriver.available).toBe(false);
    expect(await deriver.derive(join(dir, 'in.jpg'), join(dir, 'none.jpg'))).toBe('failed');
  });

  it('первое качество уложилось в бюджет — один проход: рамка «только уменьшать», EXIF снят, файл на месте', async () => {
    const vips = await fakeVips('fits', WRITE_Q_KB);
    const deriver = new VipsTerminalFaceDeriver(vips.command, { ...PROFILE, maxBytes: 100_000 });
    const output = join(dir, 'fits.jpg');

    expect(await deriver.derive(join(dir, 'original.png'), output)).toBe('ok');

    expect((await stat(output)).size).toBe(90_000);
    const [call] = await vips.calls();
    expect(call).toEqual([join(dir, 'original.png'), '--size', '480x640>', '-o', `${output}.base.jpg[Q=90,strip]`]);
    expect((await readdir(dir)).filter((name) => name.startsWith('fits.jpg'))).toEqual(['fits.jpg']);
  });

  it('не уложилось — качество ниже, из первого результата, а не из оригинала; промежуточный файл убран', async () => {
    const vips = await fakeVips('ladder', WRITE_Q_KB);
    const deriver = new VipsTerminalFaceDeriver(vips.command, PROFILE);
    const output = join(dir, 'ladder.jpg');

    expect(await deriver.derive(join(dir, 'original.jpg'), output)).toBe('ok');

    // 90, 80, 70, 60 KB are over 55 000 bytes; 50 fits.
    expect((await stat(output)).size).toBe(50_000);
    const calls = await vips.calls();
    expect(calls.map((args) => args.at(-1))).toEqual([
      `${output}.base.jpg[Q=90,strip]`,
      `${output}[Q=80,strip]`,
      `${output}[Q=70,strip]`,
      `${output}[Q=60,strip]`,
      `${output}[Q=50,strip]`,
    ]);
    expect(calls.slice(1).every((args) => args[0] === `${output}.base.jpg`)).toBe(true);
    expect((await readdir(dir)).some((name) => name.startsWith('ladder.jpg.base'))).toBe(false);
  });

  it('и последнее качество больше бюджета → tooLarge', async () => {
    const vips = await fakeVips('huge', WRITE_Q_KB);
    const deriver = new VipsTerminalFaceDeriver(vips.command, { ...PROFILE, maxBytes: 1_000 });
    expect(await deriver.derive(join(dir, 'original.jpg'), join(dir, 'huge.jpg'))).toBe('tooLarge');
    expect(await vips.calls()).toHaveLength(PROFILE.qualities.length);
  });

  it('ненулевой код выхода → failed, а не исключение', async () => {
    const vips = await fakeVips('broken', 'console.error("VipsJpeg: premature end of JPEG image"); process.exit(1);');
    const deriver = new VipsTerminalFaceDeriver(vips.command, PROFILE);
    expect(await deriver.derive(join(dir, 'original.jpg'), join(dir, 'broken.jpg'))).toBe('failed');
  });

  it('таймаут → процесс убит, failed', async () => {
    const vips = await fakeVips('hang', 'setInterval(() => {}, 1000);');
    const deriver = new VipsTerminalFaceDeriver(vips.command, PROFILE, 300);
    const started = performance.now();
    expect(await deriver.derive(join(dir, 'original.jpg'), join(dir, 'hang.jpg'))).toBe('failed');
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('исполняемого файла нет на диске → failed', async () => {
    const deriver = new VipsTerminalFaceDeriver([join(dir, 'no-such-vipsthumbnail')], PROFILE);
    expect(await deriver.derive(join(dir, 'original.jpg'), join(dir, 'missing.jpg'))).toBe('failed');
  });
});
