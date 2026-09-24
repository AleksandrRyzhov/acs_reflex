import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/** Шифртекст пин-кода так, как он хранится в `persona_pins`. */
export interface EncryptedPin {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  tag: Uint8Array;
  keyId: string;
}

/** DI-токен экземпляра PinCipher — создаётся фабрикой от AppConfigService. */
export const PIN_CIPHER = Symbol('PIN_CIPHER');

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** Отдельный ключ под каждое назначение — из одного мастер-ключа (HKDF). */
function deriveKey(master: Buffer, purpose: string, length: number): Buffer {
  // hkdfSync возвращает ArrayBuffer, а не Buffer.
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `reflex/pin/${purpose}/v1`, length));
}

/**
 * Вся криптография пин-кода (ADR-0009). Пин не хэшируется, а шифруется:
 * на этапе 2 терминал примет его только в открытом виде.
 */
export class PinCipher {
  private readonly encryptionKey: Buffer;
  private readonly hmacKey: Buffer;
  /** Отпечаток мастер-ключа — пишется в каждую строку, сверяется при старте. */
  readonly keyId: string;

  constructor(masterKeyBase64: string) {
    const master = Buffer.from(masterKeyBase64, 'base64');
    this.encryptionKey = deriveKey(master, 'aes-256-gcm', 32);
    this.hmacKey = deriveKey(master, 'hmac-sha256', 32);
    this.keyId = deriveKey(master, 'key-id', 8).toString('hex');
  }

  /**
   * Nonce — randomBytes(12) на КАЖДЫЙ вызов: повтор nonce с тем же ключом
   * в GCM раскрывает данные, поэтому никаких счётчиков и «nonce из id».
   * AAD — personaId: шифртекст привязан к своему сотруднику.
   */
  encrypt(personaId: string, pin: string): EncryptedPin {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(personaId, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag(), keyId: this.keyId };
  }

  /**
   * Бросает при чужом ключе, чужом personaId или изменённых байтах: это и есть проверка.
   * Этап 1: вызывают только тесты. Этап 2: выгрузка в терминалы. Эндпоинта для него нет и не будет.
   */
  decrypt(personaId: string, encrypted: EncryptedPin): string {
    const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, encrypted.nonce, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(personaId, 'utf8'));
    // setAuthTag — до final(): final() бросает при неверном теге, исключение не глушим.
    decipher.setAuthTag(encrypted.tag);
    return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
  }

  /** HMAC-SHA256(pin) в hex — для уникального индекса. */
  lookup(pin: string): string {
    return createHmac('sha256', this.hmacKey).update(pin, 'utf8').digest('hex');
  }
}
