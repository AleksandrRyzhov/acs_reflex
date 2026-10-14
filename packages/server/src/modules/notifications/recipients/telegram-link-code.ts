import { createHash, randomBytes } from 'node:crypto';

/** Срок ссылки подключения (ADR-0032, п. 3). */
export const TELEGRAM_LINK_TTL_MS = 15 * 60_000;

/** Base32 Крокфорда: без I, L, O, U — код читается вслух и не путается. */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 100 случайных бит — 20 знаков по 5 бит. Telegram принимает в `start` до 64 знаков `A-Za-z0-9_-`. */
const CODE_LENGTH = 20;

/** Одноразовый код подключения: 20 знаков base32 Крокфорда из 100 случайных бит. */
export function generateTelegramLinkCode(): string {
  const bytes = randomBytes(13); // 104 бита, берутся первые 100
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  bits >>= 4n;
  let code = '';
  for (let i = CODE_LENGTH - 1; i >= 0; i--) code += CROCKFORD_ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return code;
}

/** В БД — только SHA-256 (hex) кода. Регистр не важен: Крокфорд его не различает. */
export function hashTelegramLinkCode(code: string): string {
  return createHash('sha256').update(code.toUpperCase()).digest('hex');
}

/** Ссылка подключения: личный чат — `?start=`, группа — `?startgroup=`. */
export function telegramLinkUrl(botUsername: string, kind: 'private' | 'group', code: string): string {
  return `https://t.me/${botUsername}?${kind === 'group' ? 'startgroup' : 'start'}=${code}`;
}
