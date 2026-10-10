import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { SETUP_CODE_ALPHABET, SETUP_CODE_LENGTH, formatSetupCode, normalizeSetupCode } from '@reflex/shared';
import type { PrismaLike } from '../../database/transaction.types';

/**
 * Код первичной настройки (аудит 2026-10): без него форму создания
 * администратора фабрично активированного устройства занял бы первый, кто
 * откроет его адрес в сети заказчика.
 *
 * 12 символов base32 Крокфорда — 60 бит: перебор через API с лимитом
 * попыток невозможен. В БД — только SHA-256 кода; сам код печатается
 * `install-license.ts` для наклейки и паспорта изделия.
 */
export function generateSetupCode(): string {
  let code = '';
  for (let i = 0; i < SETUP_CODE_LENGTH; i++) {
    code += SETUP_CODE_ALPHABET[randomInt(SETUP_CODE_ALPHABET.length)];
  }
  return formatSetupCode(code);
}

export function hashSetupCode(code: string): string {
  return createHash('sha256').update(normalizeSetupCode(code)).digest('hex');
}

/** Сверка за постоянное время: время отказа не подсказывает, сколько символов совпало. */
export function setupCodeMatches(code: string, storedHash: string): boolean {
  const given = Buffer.from(hashSetupCode(code), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return given.length === stored.length && timingSafeEqual(given, stored);
}

export type IssueSetupCodeResult =
  | { readonly kind: 'issued'; readonly code: string }
  | { readonly kind: 'noLicense' }
  | { readonly kind: 'alreadySetUp' };

/**
 * Выпускает новый код настройки и сохраняет его хэш. Прежний код перестаёт
 * действовать. Только пока администратор не создан: после настройки код
 * ничего не открывает и не нужен.
 */
export async function issueSetupCode(db: PrismaLike): Promise<IssueSetupCodeResult> {
  if (!(await db.license.findUnique({ where: { id: 1 }, select: { id: true } }))) return { kind: 'noLicense' };
  if (await db.user.findFirst({ where: { isSuperadmin: true }, select: { id: true } })) return { kind: 'alreadySetUp' };

  const code = generateSetupCode();
  await db.license.update({ where: { id: 1 }, data: { setupCodeHash: hashSetupCode(code) } });
  return { kind: 'issued', code };
}
