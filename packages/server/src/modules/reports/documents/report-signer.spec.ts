import { describe, expect, it } from 'bun:test';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { ReportSigner } from './report-signer';

const MASTER = Buffer.alloc(32, 5).toString('base64');
const OTHER_MASTER = Buffer.alloc(32, 6).toString('base64');
const NUMBER = 'ABCDEFGHJKMN';
const SHA = createHash('sha256').update('pdf').digest('hex');
const OTHER_SHA = createHash('sha256').update('pdf!').digest('hex');

describe('ReportSigner', () => {
  const signer = new ReportSigner(MASTER);

  it('подпись проверяется; другой номер или хэш — нет', () => {
    const signature = signer.sign(NUMBER, SHA);

    expect(signature).toHaveLength(64);
    expect(signer.verify(NUMBER, SHA, signature)).toBe(true);
    expect(signer.verify('ABCDEFGHJKMP', SHA, signature)).toBe(false);
    expect(signer.verify(NUMBER, OTHER_SHA, signature)).toBe(false);
  });

  it('ключ стабилен при одном мастер-ключе', () => {
    const again = new ReportSigner(MASTER);

    expect(again.publicKey).toBe(signer.publicKey);
    expect(again.verify(NUMBER, SHA, signer.sign(NUMBER, SHA))).toBe(true);
    // Ed25519 детерминирован: та же строка — та же подпись.
    expect(again.sign(NUMBER, SHA).equals(signer.sign(NUMBER, SHA))).toBe(true);
  });

  it('другой мастер-ключ — другой ключ подписи, чужая подпись не проходит', () => {
    const other = new ReportSigner(OTHER_MASTER);

    expect(other.publicKey).not.toBe(signer.publicKey);
    expect(other.verify(NUMBER, SHA, signer.sign(NUMBER, SHA))).toBe(false);
  });

  it('публичный ключ — 32 байта base64url, им подпись проверяется без сервера', () => {
    expect(signer.publicKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(signer.publicKey, 'base64url')).toHaveLength(32);

    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: signer.publicKey }, format: 'jwk' });
    const message = Buffer.from(`reflex-report:v1:${NUMBER}:${SHA}`, 'utf8');
    expect(verify(null, message, key, signer.sign(NUMBER, SHA))).toBe(true);
  });
});
