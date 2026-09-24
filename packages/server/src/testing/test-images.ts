/**
 * Тестовые изображения из байтов (шаг 68): заголовок с нужными размерами,
 * затем мусор. Декодировать их никто не будет — probeImage читает только
 * заголовок, а превью в тестах делает поддельный генератор.
 *
 * `seed` меняет хвост — так получаются разные файлы (разные sha256) одного размера.
 */

export function buildPng(width: number, height: number, seed = 0): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(header.buffer);
  view.setUint32(8, 13); // длина IHDR
  header.set([0x49, 0x48, 0x44, 0x52], 12); // 'IHDR'
  view.setUint32(16, width);
  view.setUint32(20, height);
  return concat(header, garbage(64, seed));
}

/** `sofMarker` — 0xC0 (baseline) или 0xC2 (progressive). */
export function buildJpeg(width: number, height: number, options: { seed?: number; sofMarker?: number } = {}): Uint8Array<ArrayBuffer> {
  const soi = [0xff, 0xd8];
  // APP0 (JFIF): длина 16 = 2 байта длины + 14 байт данных.
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  return concat(Uint8Array.from([...soi, ...app0]), jpegSof(width, height, options.sofMarker ?? 0xc0), garbage(64, options.seed ?? 0));
}

/** Сегмент SOFn: длина 11, точность 8, высота, ширина, 1 компонент. */
export function jpegSof(width: number, height: number, marker = 0xc0): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([0xff, marker, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00]);
}

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function garbage(length: number, seed: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + seed * 7 + 13) & 0xff);
}
