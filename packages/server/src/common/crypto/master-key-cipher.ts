import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/** Секрет в БД: четыре колонки `*_nonce`, `*_cipher`, `*_tag`, `*_key_id` — как пароль устройства (ADR-0021). */
export interface EncryptedSecret {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  tag: Uint8Array;
  keyId: string;
}

/**
 * Почему не расшифровалось: `keyMismatch` — строка записана другим
 * PIN_MASTER_KEY (базу восстановили без её `.env`), секрет нужно ввести заново;
 * `corrupted` — ключ тот, но не сходятся байты, AAD или тег.
 */
export type MasterKeyCipherErrorCode = 'keyMismatch' | 'corrupted';

/** Ни секрета, ни шифртекста, ни ключа — только назначение и код. */
export class MasterKeyCipherError extends Error {
  constructor(
    readonly code: MasterKeyCipherErrorCode,
    purpose: string,
  ) {
    super(
      code === 'keyMismatch'
        ? `Secret "${purpose}" was encrypted with another PIN_MASTER_KEY — enter it again`
        : `Secret "${purpose}" cannot be decrypted: data or AAD do not match`,
    );
    this.name = 'MasterKeyCipherError';
  }
}

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

function derive(master: Buffer, info: string, length: number): Buffer {
  // hkdfSync возвращает ArrayBuffer, а не Buffer.
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, length));
}

/**
 * AAD привязывает шифртекст к его владельцу и к ключу: в hex-отпечатке нет `/`,
 * поэтому склейка однозначна.
 */
function additionalData(aad: string, keyId: string): Buffer {
  return Buffer.from(`${aad}/${keyId}`, 'utf8');
}

/**
 * AES-256-GCM для секретов, которые серверу нужны в открытом виде (шаг 159 —
 * токен и прокси Telegram-бота, шаг 169 — пароль почты), по образцу
 * DeviceSecretCipher, с назначением параметром. Ключ — HKDF от PIN_MASTER_KEY,
 * `info = reflex/<назначение>/v1` (ADR-0032, п. 2): нового секрета для бэкапа
 * нет, у каждого назначения свой ключ. Отпечаток ключа рядом с шифртекстом
 * выводится своим info и ничего не говорит о ключе шифрования.
 *
 * DeviceSecretCipher не тронут: у него свои строки HKDF, и их смена сделала бы
 * нечитаемыми все сохранённые пароли устройств.
 */
export class MasterKeyCipher {
  private readonly encryptionKey: Buffer;
  /** Отпечаток мастер-ключа для назначения — пишется в строку, сверяется при чтении. */
  readonly keyId: string;

  constructor(
    masterKeyBase64: string,
    private readonly purpose: string,
  ) {
    const master = Buffer.from(masterKeyBase64, 'base64');
    this.encryptionKey = derive(master, `reflex/${purpose}/v1`, 32);
    this.keyId = derive(master, `reflex/${purpose}/key-id/v1`, 8).toString('hex');
  }

  /** Случайный nonce на КАЖДЫЙ вызов: повтор nonce под одним ключом GCM раскрывает данные (ADR-0009). */
  encrypt(aad: string, secret: string): { nonce: Buffer; ciphertext: Buffer; tag: Buffer; keyId: string } {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(additionalData(aad, this.keyId));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag(), keyId: this.keyId };
  }

  /**
   * Чужой отпечаток сообщается как есть, до попытки: GCM сказал бы только
   * «bad decrypt», а оператору нужно «введите секрет заново».
   */
  decrypt(aad: string, encrypted: EncryptedSecret): string {
    if (encrypted.keyId !== this.keyId) throw new MasterKeyCipherError('keyMismatch', this.purpose);
    try {
      const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, encrypted.nonce, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(additionalData(aad, encrypted.keyId));
      decipher.setAuthTag(encrypted.tag);
      return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new MasterKeyCipherError('corrupted', this.purpose);
    }
  }
}
