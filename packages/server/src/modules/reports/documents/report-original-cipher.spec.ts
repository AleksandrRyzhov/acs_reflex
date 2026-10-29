import { describe, expect, it } from 'bun:test';
import { REPORT_ORIGINAL_KEY_PATTERN } from '@reflex/shared';
import { generateOriginalKey, openOriginal, sealOriginal } from './report-original-cipher';

const NUMBER = 'ABCDEFGHJKMN';
const PDF = new TextEncoder().encode('%PDF-1.7\nТабель: Иванов — 160 ч\n%%EOF');

describe('шифр оригинала документа (ADR-0041)', () => {
  it('ключ — 22 знака base64url, каждый раз новый', () => {
    const key = generateOriginalKey();
    expect(key).toMatch(REPORT_ORIGINAL_KEY_PATTERN);
    expect(generateOriginalKey()).not.toBe(key);
  });

  it('туда и обратно — те же байты; в шифротексте нет открытого текста', () => {
    const key = generateOriginalKey();
    const sealed = sealOriginal(NUMBER, key, PDF);

    expect(sealed.subarray(0, 4).toString('ascii')).toBe('RXO1');
    expect(sealed.includes(Buffer.from('%PDF'))).toBe(false);
    expect(openOriginal(NUMBER, key, sealed)).toEqual(Buffer.from(PDF));
  });

  it('тот же PDF дважды — разный шифротекст: IV случайный', () => {
    const key = generateOriginalKey();
    expect(sealOriginal(NUMBER, key, PDF).equals(sealOriginal(NUMBER, key, PDF))).toBe(false);
  });

  it('чужой ключ — null', () => {
    const sealed = sealOriginal(NUMBER, generateOriginalKey(), PDF);
    expect(openOriginal(NUMBER, generateOriginalKey(), sealed)).toBeNull();
  });

  it('файл чужого номера с верным ключом — null: номер — часть ключа и AAD', () => {
    const key = generateOriginalKey();
    const sealed = sealOriginal(NUMBER, key, PDF);
    expect(openOriginal('ZZZZZZZZZZZZ', key, sealed)).toBeNull();
  });

  it('один изменённый байт шифротекста, тега или IV — null', () => {
    const key = generateOriginalKey();
    const sealed = sealOriginal(NUMBER, key, PDF);
    for (const offset of [5, 20, sealed.length - 1]) {
      const broken = Buffer.from(sealed);
      broken[offset]! ^= 0x01;
      expect(openOriginal(NUMBER, key, broken)).toBeNull();
    }
  });

  it('не наш формат и обрезанный файл — null', () => {
    const key = generateOriginalKey();
    expect(openOriginal(NUMBER, key, PDF)).toBeNull();
    expect(openOriginal(NUMBER, key, sealOriginal(NUMBER, key, PDF).subarray(0, 20))).toBeNull();
  });
});
