import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { isUniqueViolation } from '../../../common/database/prisma-errors';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Пароль SIP-учётки. Как пароль устройства (ADR-0021): AES-256-GCM, ключ из
 * PIN_MASTER_KEY, но контекст HKDF `intercom-sip` — пароль терминала им не
 * расшифровать. AAD — устройство и отпечаток ключа: строка, скопированная
 * на другое устройство, не откроется.
 */
const ENCRYPTION_INFO = 'intercom-sip';
const KEY_ID_INFO = 'intercom-sip/key-id';
const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export interface EncryptedSipPassword {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  tag: Uint8Array;
  keyId: string;
}

function derive(master: Buffer, info: string, length: number): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, length));
}

function additionalData(deviceId: string, keyId: string): Buffer {
  return Buffer.from(`${deviceId}/${keyId}`, 'utf8');
}

export class SipPasswordCipher {
  private readonly encryptionKey: Buffer;
  readonly keyId: string;

  constructor(masterKeyBase64: string) {
    const master = Buffer.from(masterKeyBase64, 'base64');
    this.encryptionKey = derive(master, ENCRYPTION_INFO, 32);
    this.keyId = derive(master, KEY_ID_INFO, 8).toString('hex');
  }

  encrypt(deviceId: string, secret: string): EncryptedSipPassword {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.encryptionKey, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(additionalData(deviceId, this.keyId));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return { nonce, ciphertext, tag: cipher.getAuthTag(), keyId: this.keyId };
  }

  decrypt(deviceId: string, encrypted: EncryptedSipPassword): string {
    const decipher = createDecipheriv(ALGORITHM, this.encryptionKey, encrypted.nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(additionalData(deviceId, encrypted.keyId));
    decipher.setAuthTag(encrypted.tag);
    return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
  }
}

/** 16 символов — верхний предел пароля терминала (шаг 213). */
export function randomSipPassword(): string {
  let password = '';
  for (let index = 0; index < 16; index++) password += ALPHABET[randomInt(ALPHABET.length)]!;
  return password;
}

@Injectable()
export class SipAccountsRepository {
  constructor(private readonly cipher: SipPasswordCipher) {}

  /**
   * Учётка принятого терминала. Нет строки — создаём (`rx` + 6 цифр, пароль 16).
   * Шифрование — до записи. Пароль возвращается только вызывающему, в лог не попадает.
   */
  async ensure(db: PrismaLike, deviceId: string): Promise<{ username: string; password: string }> {
    const existing = await this.read(db, deviceId);
    if (existing) return existing;
    for (let attempt = 0; attempt < 8; attempt++) {
      const username = `rx${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
      try {
        return await this.create(db, deviceId, username);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const raced = await this.read(db, deviceId);
        if (raced) return raced;
      }
    }
    throw new AppException('common.internal');
  }

  /**
   * Создаёт учётку и возвращает пароль вызывающему (шаг 214 зальёт его на терминал).
   * В журнал, лог и ответ API пароль не кладётся — это делает только вызывающий код,
   * и только на терминал.
   */
  async create(
    db: PrismaLike,
    deviceId: string,
    username: string,
    password = randomSipPassword(),
  ): Promise<{ username: string; password: string }> {
    const encrypted = this.cipher.encrypt(deviceId, password);
    await db.intercomSipAccount.create({
      data: {
        deviceId,
        username,
        passwordNonce: new Uint8Array(encrypted.nonce),
        passwordCipher: new Uint8Array(encrypted.ciphertext),
        passwordTag: new Uint8Array(encrypted.tag),
        passwordKeyId: encrypted.keyId,
      },
    });
    return { username, password };
  }

  private async read(db: PrismaLike, deviceId: string): Promise<{ username: string; password: string } | null> {
    const row = await db.intercomSipAccount.findUnique({
      where: { deviceId },
      select: { username: true, passwordNonce: true, passwordCipher: true, passwordTag: true, passwordKeyId: true },
    });
    if (!row) return null;
    return {
      username: row.username,
      password: this.cipher.decrypt(deviceId, {
        nonce: row.passwordNonce,
        ciphertext: row.passwordCipher,
        tag: row.passwordTag,
        keyId: row.passwordKeyId,
      }),
    };
  }

  /** Пароль для проверки digest. Нет строки — `null`. Чужой ключ бросает ошибку crypto без текста пароля. */
  async passwordOf(db: PrismaLike, deviceId: string): Promise<string | null> {
    const row = await db.intercomSipAccount.findUnique({
      where: { deviceId },
      select: { passwordNonce: true, passwordCipher: true, passwordTag: true, passwordKeyId: true },
    });
    if (!row) return null;
    return this.cipher.decrypt(deviceId, {
      nonce: row.passwordNonce,
      ciphertext: row.passwordCipher,
      tag: row.passwordTag,
      keyId: row.passwordKeyId,
    });
  }
}
