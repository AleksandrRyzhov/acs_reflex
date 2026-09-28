import { describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { PinCipher } from '../../personas/pin/pin-cipher';
import { DeviceSecretCipher, type EncryptedDeviceSecret } from './device-secret-cipher';

const MASTER = Buffer.alloc(32, 3).toString('base64');
const OTHER_MASTER = Buffer.alloc(32, 4).toString('base64');
// Made-up password for the tests: never a real device password in the repository.
const PASSWORD = 'Test-Pa55word';

function flipFirstByte(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  copy[0] = copy[0]! ^ 0xff;
  return copy;
}

describe('DeviceSecretCipher', () => {
  const cipher = new DeviceSecretCipher(MASTER);
  const deviceId = randomUUID();

  describe('пароль расшифровывается только своим ключом и только для своего устройства', () => {
    const encrypted: EncryptedDeviceSecret = cipher.encrypt(deviceId, PASSWORD);

    it('свой ключ и своё устройство — исходный пароль', () => {
      expect(cipher.decrypt(deviceId, encrypted)).toBe(PASSWORD);
    });

    it('чужое устройство (AAD) — бросает: строку нельзя переписать на другой терминал', () => {
      expect(() => cipher.decrypt(randomUUID(), encrypted)).toThrow();
    });

    it('подменённый key_id (он тоже в AAD) — бросает', () => {
      expect(() => cipher.decrypt(deviceId, { ...encrypted, keyId: '0000000000000000' })).toThrow();
    });

    it('изменённый байт тега или шифртекста — бросает', () => {
      expect(() => cipher.decrypt(deviceId, { ...encrypted, tag: flipFirstByte(encrypted.tag) })).toThrow();
      expect(() =>
        cipher.decrypt(deviceId, { ...encrypted, ciphertext: flipFirstByte(encrypted.ciphertext) }),
      ).toThrow();
    });

    it('другой мастер-ключ — бросает', () => {
      expect(() => new DeviceSecretCipher(OTHER_MASTER).decrypt(deviceId, encrypted)).toThrow();
    });
  });

  it('один и тот же пароль шифруется по-разному: nonce случайный на каждый вызов', () => {
    const first = cipher.encrypt(deviceId, PASSWORD);
    const second = cipher.encrypt(deviceId, PASSWORD);

    expect(Buffer.from(first.nonce).equals(Buffer.from(second.nonce))).toBe(false);
    expect(Buffer.from(first.ciphertext).equals(Buffer.from(second.ciphertext))).toBe(false);
  });

  it('форма шифртекста совпадает с CHECK в миграции: nonce 12 байт, тег 16', () => {
    const encrypted = cipher.encrypt(deviceId, PASSWORD);

    expect(encrypted.nonce.length).toBe(12);
    expect(encrypted.tag.length).toBe(16);
    expect(encrypted.keyId).toMatch(/^[0-9a-f]{16}$/);
  });

  it('шифртекст не содержит пароля открытым текстом', () => {
    const encrypted = cipher.encrypt(deviceId, PASSWORD);

    expect(Buffer.from(encrypted.ciphertext).toString('utf8')).not.toContain(PASSWORD);
  });

  it('ключ отделён от ключа пин-кодов: тот же мастер, но свой подключ и свой отпечаток', () => {
    // HKDF с разными контекстами: пароль устройства не расшифровать ключом пинов, и наоборот.
    expect(cipher.keyId).not.toBe(new PinCipher(MASTER).keyId);
    expect(cipher.keyId).toBe(new DeviceSecretCipher(MASTER).keyId);
    expect(cipher.keyId).not.toBe(new DeviceSecretCipher(OTHER_MASTER).keyId);
  });
});
