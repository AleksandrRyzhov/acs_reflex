import { randomBytes } from 'node:crypto';

/**
 * Идентификатор лицензии вида LIC-2026-A7F3C1D2 — для реестра выпущенных
 * ключей. Случайная часть — 32 бита криптографического генератора: прежние
 * 24 бита `Math.random()` давали совпадения в реестре уже на тысячах
 * выпусков в год (парадокс дней рождения: половина шансов к ~5000).
 */
export function generateLicenseId(now: Date = new Date()): string {
  return `LIC-${now.getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
}
