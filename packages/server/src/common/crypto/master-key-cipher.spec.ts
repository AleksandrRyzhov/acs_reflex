import { describe, expect, it } from 'bun:test';
import { MasterKeyCipher, MasterKeyCipherError } from './master-key-cipher';

const MASTER = Buffer.alloc(32, 5).toString('base64');
const OTHER_MASTER = Buffer.alloc(32, 6).toString('base64');
// Выдуманный секрет: настоящих токенов в репозитории нет.
const SECRET = '123456789:AAFake-token_for_tests_only_000000';

function decryptError(run: () => unknown): MasterKeyCipherError {
  try {
    run();
  } catch (error) {
    if (error instanceof MasterKeyCipherError) return error;
    throw error;
  }
  throw new Error('decrypt did not throw');
}

describe('MasterKeyCipher', () => {
  const cipher = new MasterKeyCipher(MASTER, 'telegram');

  it('туда-обратно: свой ключ и свой AAD — исходный секрет', () => {
    const encrypted = cipher.encrypt('telegram-bot', SECRET);
    expect(encrypted.keyId).toBe(cipher.keyId);
    expect(Buffer.from(encrypted.ciphertext).toString('utf8')).not.toContain(SECRET);
    expect(cipher.decrypt('telegram-bot', encrypted)).toBe(SECRET);
  });

  it('nonce каждый раз новый', () => {
    const first = cipher.encrypt('telegram-bot', SECRET);
    const second = cipher.encrypt('telegram-bot', SECRET);
    expect(Buffer.from(first.nonce).equals(Buffer.from(second.nonce))).toBe(false);
  });

  it('чужой AAD — ошибка', () => {
    const encrypted = cipher.encrypt('telegram-bot', SECRET);
    expect(decryptError(() => cipher.decrypt('mail-settings', encrypted)).code).toBe('corrupted');
  });

  it('другой мастер-ключ — ошибка с понятным кодом keyMismatch, а не «bad decrypt»', () => {
    const encrypted = cipher.encrypt('telegram-bot', SECRET);
    const other = new MasterKeyCipher(OTHER_MASTER, 'telegram');
    const error = decryptError(() => other.decrypt('telegram-bot', encrypted));
    expect(error.code).toBe('keyMismatch');
    expect(error.message).toContain('PIN_MASTER_KEY');
    expect(error.message).not.toContain(SECRET);
  });

  it('разные purpose дают разные ключи и отпечатки', () => {
    const mail = new MasterKeyCipher(MASTER, 'mail');
    expect(mail.keyId).not.toBe(cipher.keyId);
    const encrypted = cipher.encrypt('telegram-bot', SECRET);
    // Даже с подменённым отпечатком чужое назначение не расшифрует.
    expect(decryptError(() => mail.decrypt('telegram-bot', { ...encrypted, keyId: mail.keyId })).code).toBe(
      'corrupted',
    );
  });
});
