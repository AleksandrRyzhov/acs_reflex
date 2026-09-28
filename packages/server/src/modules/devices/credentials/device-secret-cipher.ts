import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** Device password ciphertext as stored in `devices.password_*`. */
export interface EncryptedDeviceSecret {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  tag: Uint8Array;
  keyId: string;
}

/** DI token of the DeviceSecretCipher instance — built by a factory from AppConfigService. */
export const DEVICE_SECRET_CIPHER = Symbol('DEVICE_SECRET_CIPHER');

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * HKDF contexts. The encryption subkey uses the context the plan fixes
 * (stage2-devices.md, «Модель данных»); the fingerprint gets its own, so the
 * published key id says nothing about the encryption key (same as PinCipher).
 * Both differ from the `reflex/pin/*` contexts: one master, separate keys per purpose.
 */
const ENCRYPTION_INFO = 'reflex/device-credentials/v1';
const KEY_ID_INFO = 'reflex/device-credentials/key-id/v1';

function derive(master: Buffer, info: string, length: number): Buffer {
  // hkdfSync returns an ArrayBuffer, not a Buffer.
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, length));
}

/**
 * AAD binds the ciphertext to its device and key (stage2-devices.md, «Безопасность»):
 * a password row copied onto another device does not decrypt, so a swapped row
 * cannot send one terminal's password to another address. `/` cannot occur in
 * a UUID or a hex key id, so the concatenation is unambiguous.
 */
function additionalData(deviceId: string, keyId: string): Buffer {
  return Buffer.from(`${deviceId}/${keyId}`, 'utf8');
}

/**
 * Device password encryption. Not a hash: the server has to send the password
 * to the terminal (digest needs it in the clear on our side).
 *
 * The key is derived from PIN_MASTER_KEY: no new secret to generate, back up
 * and lose — `.env` already goes into the backup (step 83). Losing the master
 * key means re-entering device passwords, which is cheap compared to pins.
 */
export class DeviceSecretCipher {
  private readonly encryptionKey: Buffer;
  /** Master-key fingerprint — written to each row, compared at startup. */
  readonly keyId: string;

  constructor(masterKeyBase64: string) {
    const master = Buffer.from(masterKeyBase64, 'base64');
    this.encryptionKey = derive(master, ENCRYPTION_INFO, 32);
    this.keyId = derive(master, KEY_ID_INFO, 8).toString('hex');
  }

  /** A random nonce on EVERY call: a repeated nonce under one GCM key leaks data (ADR-0009). */
  encrypt(deviceId: string, secret: string): EncryptedDeviceSecret {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(additionalData(deviceId, this.keyId));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag(), keyId: this.keyId };
  }

  /**
   * Throws on a foreign key, a foreign device or altered bytes — that is the check.
   * The error comes from node:crypto and carries no plaintext or ciphertext.
   */
  decrypt(deviceId: string, encrypted: EncryptedDeviceSecret): string {
    const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, encrypted.nonce, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(additionalData(deviceId, encrypted.keyId));
    // setAuthTag before final(): final() throws on a wrong tag, the exception is not swallowed.
    decipher.setAuthTag(encrypted.tag);
    return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
  }
}
