/**
 * Картинки, которые можно декодировать (в отличие от test-images.ts — там только
 * заголовки): для тестов Bun.Image без файлов-образцов в репозитории. Пиксели
 * рисуются в BMP (его Bun.Image декодирует), дальше — `Bun.Image` в нужный формат.
 *
 * Узор шумный (`noise`), чтобы JPEG не сжимался в точку: лестнице качеств лица
 * для терминала (шаг 114) нужен файл, который в бюджет укладывается не сразу.
 * `seed` меняет пиксели — разные картинки (и разные лица после обработки) одного размера.
 */
export async function testImage(
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  options: { noise?: boolean; orientation?: number; seed?: number } = {},
): Promise<Uint8Array> {
  const image = new Bun.Image(bmp(width, height, options.noise ?? false, options.seed ?? 0));
  const bytes = await (format === 'jpeg' ? image.jpeg({ quality: 95 }) : image.png()).bytes();
  return options.orientation === undefined ? bytes : withExif(bytes, options.orientation);
}

/** Строка в EXIF тестового JPEG (ImageDescription) — по ней видно, что метаданные не ушли дальше. */
export const EXIF_MARKER = 'REFLEX-EXIF-MARKER';

/** Есть ли в байтах сегмент EXIF или метка тестового EXIF. */
export function hasExif(bytes: Uint8Array): boolean {
  const buffer = Buffer.from(bytes);
  return buffer.includes('Exif\0') || buffer.includes(EXIF_MARKER);
}

/** JPEG, у которого в SOF вписан размер `width × height`, а данные — от картинки 8×8: «бомба» по заголовку. */
export async function jpegClaiming(width: number, height: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(await testImage(8, 8, 'jpeg'));
  for (let i = 2; i < bytes.length - 9; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xc0) {
      bytes.set([height >> 8, height & 0xff, width >> 8, width & 0xff], i + 5);
      return bytes;
    }
  }
  throw new Error('SOF0 not found in the test JPEG');
}

function bmp(width: number, height: number, noise: boolean, variant: number): Uint8Array {
  const row = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(54 + row * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, row * height, true);
  let seed = variant + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = 54 + y * row + x * 3;
      if (noise) {
        // LCG: детерминированный шум, одинаковый от запуска к запуску.
        seed = (seed * 1_103_515_245 + 12_345) >>> 0;
        bytes.set([seed & 0xff, (seed >> 8) & 0xff, (seed >> 16) & 0xff], offset);
      } else {
        bytes.set([(x * 7 + variant) & 0xff, (y * 5 + variant * 3) & 0xff, ((x ^ y) * 3 + variant * 11) & 0xff], offset);
      }
    }
  }
  return bytes;
}

/** Вставляет после SOI сегмент APP1 с Orientation и меткой EXIF_MARKER. */
function withExif(jpeg: Uint8Array, orientation: number): Uint8Array {
  const marker = new TextEncoder().encode(`${EXIF_MARKER}\0`);
  const markerOffset = 8 + 2 + 2 * 12 + 4;
  const tiff = new Uint8Array(markerOffset + marker.length);
  const view = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d]); // big-endian
  view.setUint16(2, 42);
  view.setUint32(4, 8);
  view.setUint16(8, 2);
  // Orientation (SHORT)
  view.setUint16(10, 0x0112);
  view.setUint16(12, 3);
  view.setUint32(14, 1);
  view.setUint16(18, orientation);
  // ImageDescription (ASCII)
  view.setUint16(22, 0x010e);
  view.setUint16(24, 2);
  view.setUint32(26, marker.length);
  view.setUint32(30, markerOffset);
  tiff.set(marker, markerOffset);

  const header = new TextEncoder().encode('Exif\0\0');
  const length = 2 + header.length + tiff.length;
  const out = new Uint8Array(jpeg.length + 2 + length);
  out.set(jpeg.subarray(0, 2));
  out.set([0xff, 0xe1, length >> 8, length & 0xff], 2);
  out.set(header, 6);
  out.set(tiff, 6 + header.length);
  out.set(jpeg.subarray(2), 6 + header.length + tiff.length);
  return out;
}
