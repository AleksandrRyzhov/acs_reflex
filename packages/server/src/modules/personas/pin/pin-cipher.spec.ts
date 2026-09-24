import { describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { PinCipher, type EncryptedPin } from './pin-cipher';

const MASTER = Buffer.alloc(32, 3).toString('base64');
const OTHER_MASTER = Buffer.alloc(32, 4).toString('base64');

function flipFirstByte(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[0] = copy[0]! ^ 0xff;
  return copy;
}

describe('PinCipher', () => {
  const cipher = new PinCipher(MASTER);
  const personaId = randomUUID();

  describe('пин расшифровывается только своим ключом и только для своего сотрудника', () => {
    const encrypted: EncryptedPin = cipher.encrypt(personaId, '739148');

    it('свой ключ и свой сотрудник — исходный пин', () => {
      expect(cipher.decrypt(personaId, encrypted)).toBe('739148');
    });

    it('другой personaId (AAD) — бросает', () => {
      expect(() => cipher.decrypt(randomUUID(), encrypted)).toThrow();
    });

    it('изменённый байт тега — бросает', () => {
      expect(() => cipher.decrypt(personaId, { ...encrypted, tag: flipFirstByte(encrypted.tag) })).toThrow();
    });

    it('изменённый байт шифртекста — бросает', () => {
      expect(() =>
        cipher.decrypt(personaId, { ...encrypted, ciphertext: flipFirstByte(encrypted.ciphertext) }),
      ).toThrow();
    });

    it('другой мастер-ключ — бросает', () => {
      expect(() => new PinCipher(OTHER_MASTER).decrypt(personaId, encrypted)).toThrow();
    });
  });

  it('один и тот же пин шифруется по-разному, но lookup одинаковый', () => {
    const first = cipher.encrypt(personaId, '739148');
    const second = cipher.encrypt(personaId, '739148');

    expect(Buffer.from(first.nonce).equals(Buffer.from(second.nonce))).toBe(false);
    expect(Buffer.from(first.ciphertext).equals(Buffer.from(second.ciphertext))).toBe(false);
    expect(cipher.lookup('739148')).toBe(cipher.lookup('739148'));
  });

  it('форма шифртекста: nonce 12 байт, тег 16 байт, отпечаток ключа', () => {
    const encrypted = cipher.encrypt(personaId, '1234');
    expect(encrypted.nonce.length).toBe(12);
    expect(encrypted.tag.length).toBe(16);
    expect(encrypted.keyId).toBe(cipher.keyId);
    expect(cipher.keyId).toMatch(/^[0-9a-f]{16}$/);
  });

  it('отпечаток и HMAC зависят от мастер-ключа', () => {
    const other = new PinCipher(OTHER_MASTER);
    expect(other.keyId).not.toBe(cipher.keyId);
    expect(other.lookup('739148')).not.toBe(cipher.lookup('739148'));
  });

  it('разные пины — разный lookup', () => {
    expect(cipher.lookup('1234')).not.toBe(cipher.lookup('12340'));
  });
});
