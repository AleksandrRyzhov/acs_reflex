import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** Начало файла оригинала: формат и его версия (ADR-0041, п. 2). */
const MAGIC = Buffer.from('RXO1', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;
/** Ключ оригинала — 16 байт: 128 бит не перебрать, а QR остаётся мелким. */
const KEY_BYTES = 16;

/**
 * Ключ оригинала (ADR-0041, п. 1): уходит только в QR-код и ссылку письма,
 * сервер его не хранит. base64url без `=` — 22 знака (`REPORT_ORIGINAL_KEY_PATTERN`).
 */
export function generateOriginalKey(): string {
  return randomBytes(KEY_BYTES).toString('base64url');
}

/** Ключ шифрования — свой у каждого номера: один ключ оригинала не откроет чужой документ. */
function encryptionKey(number: string, originalKey: string): Buffer {
  const secret = Buffer.from(originalKey, 'base64url');
  // hkdfSync возвращает ArrayBuffer, не Buffer.
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), `reflex/reports/original/v1:${number}`, 32));
}

function additionalData(number: string): Buffer {
  return Buffer.from(`reflex-report-original:v1:${number}`, 'utf8');
}

/** PDF → `RXO1` · IV · тег GCM · шифротекст (AES-256-GCM, AAD — номер). */
export function sealOriginal(number: string, originalKey: string, pdf: Uint8Array): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(number, originalKey), iv);
  cipher.setAAD(additionalData(number));
  const encrypted = Buffer.concat([cipher.update(pdf), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]);
}

/**
 * Расшифровка; `null` — ключ не подходит, файл чужого номера или испорчен:
 * тег GCM их не различает, и вызывающему различать незачем.
 */
export function openOriginal(number: string, originalKey: string, sealed: Uint8Array): Buffer | null {
  const bytes = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  if (bytes.length < HEADER_BYTES || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) return null;
  const iv = bytes.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = bytes.subarray(MAGIC.length + IV_BYTES, HEADER_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(number, originalKey), iv);
    decipher.setAAD(additionalData(number));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(bytes.subarray(HEADER_BYTES)), decipher.final()]);
  } catch {
    return null;
  }
}
