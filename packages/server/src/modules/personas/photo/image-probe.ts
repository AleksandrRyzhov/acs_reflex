import type { PhotoMimeType } from '@reflex/shared';

export interface ImageProbe {
  mime: PhotoMimeType;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** `IHDR` в ASCII — первый чанк PNG, байты 12–15. */
const PNG_IHDR = [0x49, 0x48, 0x44, 0x52];

/** SOFn с размерами кадра: C0–CF, кроме C4 (DHT), C8 (JPG), CC (DAC). */
const JPEG_SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;

/**
 * Тип и размеры изображения по заголовку, без декодирования (шаг 68, ADR-0010).
 *
 * Тип определяется только по сигнатуре: заявленный `Content-Type` и расширение
 * не значат ничего. Размеры нужны до любого декодирования — по ним отсекается
 * decompression bomb. `null` — не JPEG и не PNG, или заголовок повреждён;
 * любое чтение за границей буфера — тоже `null`, а не исключение.
 */
export function probeImage(bytes: Uint8Array): ImageProbe | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return probePng(bytes);
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return probeJpeg(bytes);
  return null;
}

function probePng(bytes: Uint8Array): ImageProbe | null {
  if (bytes.length < 24) return null;
  if (!PNG_IHDR.every((byte, index) => bytes[12 + index] === byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
}

function probeJpeg(bytes: Uint8Array): ImageProbe | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readUint16 = (offset: number): number | null =>
    offset + 2 <= bytes.length ? view.getUint16(offset) : null;

  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    // Заполнители: перед маркером может стоять сколько угодно FF.
    // markerStart — последний FF, от него считаются смещения полей сегмента.
    while (bytes[offset + 1] === 0xff) offset++;
    const markerStart = offset;
    const marker = bytes[markerStart + 1];
    if (marker === undefined) return null;

    // Маркеры без длины: RSTn и TEM.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset = markerStart + 2;
      continue;
    }

    // Начались сжатые данные или файл кончился, а размеров кадра так и не было.
    if (marker === JPEG_SOS || marker === JPEG_EOI) return null;

    if (JPEG_SOF_MARKERS.has(marker)) {
      const height = readUint16(markerStart + 5);
      const width = readUint16(markerStart + 7);
      if (height === null || width === null) return null;
      return { mime: 'image/jpeg', width, height };
    }

    const length = readUint16(markerStart + 2);
    // Длина включает сами два байта длины: меньше 2 — повреждение (и вечный цикл).
    if (length === null || length < 2) return null;
    const next = markerStart + 2 + length;
    if (next > bytes.length) return null;
    offset = next;
  }
  return null;
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
}
