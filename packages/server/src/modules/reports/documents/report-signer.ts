import { createPrivateKey, createPublicKey, hkdfSync, sign, verify, type KeyObject } from 'node:crypto';

/** DI-токен подписи — строится фабрикой из `AppConfigService.pinMasterKey`. */
export const REPORT_SIGNER = Symbol('REPORT_SIGNER');

/** HKDF-контекст ключа подписи (ADR-0030, п. 5); свой у каждого назначения мастер-ключа. */
const SIGNING_INFO = 'reflex/reports/sign/v1';

/**
 * Обёртка PKCS#8 для «сырого» семени Ed25519: node:crypto не принимает
 * 32 байта семени напрямую, а этот префикс (RFC 8410) превращает их в DER.
 */
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/** Подписываемая строка — версия формата, номер и хэш файла. */
function signedMessage(number: string, sha256Hex: string): Buffer {
  return Buffer.from(`reflex-report:v1:${number}:${sha256Hex}`, 'utf8');
}

/**
 * Подпись документов отчётов (шаг 143, ADR-0030, п. 5): Ed25519, ключ
 * производный от `PIN_MASTER_KEY` — нового секрета нет, бэкап `.env` уже
 * покрывает его (ADR-0009). Публичный ключ показывается в «Системе» и на
 * странице проверки: по нему подпись проверяется и без сервера.
 */
export class ReportSigner {
  private readonly privateKey: KeyObject;
  private readonly publicKeyObject: KeyObject;
  /** Публичный ключ — 32 байта, base64url. */
  readonly publicKey: string;

  constructor(masterKeyBase64: string) {
    const master = Buffer.from(masterKeyBase64, 'base64');
    // hkdfSync возвращает ArrayBuffer, не Buffer.
    const seed = Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), SIGNING_INFO, 32));
    this.privateKey = createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    this.publicKeyObject = createPublicKey(this.privateKey);
    // Экспорт `jwk` даёт `x` — те же 32 «сырых» байта уже в base64url.
    this.publicKey = this.publicKeyObject.export({ format: 'jwk' }).x!;
  }

  /** 64 байта подписи. Алгоритм `null`: у Ed25519 хэш встроен. */
  sign(number: string, sha256Hex: string): Buffer {
    return sign(null, signedMessage(number, sha256Hex), this.privateKey);
  }

  verify(number: string, sha256Hex: string, signature: Uint8Array): boolean {
    return verify(null, signedMessage(number, sha256Hex), this.publicKeyObject, signature);
  }
}
