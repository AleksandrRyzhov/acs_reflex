import { describe, expect, it } from 'bun:test';
import { parseOriginalKey, parseVerifyLink, reportOriginalRequestSchema } from './document-original';

const KEY = 'AbCdEfGhIjKlMnOpQr_-12';

describe('оригинал документа: ключ и ссылка QR (ADR-0041)', () => {
  it('адрес из QR — номер и ключ', () => {
    expect(parseVerifyLink(`https://skud.example.ru/verify/ABCDEFGHJKMN#${KEY}`)).toEqual({
      number: 'ABCDEFGHJKMN',
      key: KEY,
    });
  });

  it('адрес без ключа (документ до ADR-0041) и с дефисами в номере', () => {
    expect(parseVerifyLink('http://192.168.0.10/verify/ABCD-EFGH-JKMN')).toEqual({ number: 'ABCDEFGHJKMN', key: null });
  });

  it('QR без адреса сервера — reflex:doc:<номер>#<ключ>', () => {
    expect(parseVerifyLink(`reflex:doc:ABCDEFGHJKMN#${KEY}`)).toEqual({ number: 'ABCDEFGHJKMN', key: KEY });
    expect(parseVerifyLink('REFLEX:DOC:ABCDEFGHJKMN')).toEqual({ number: 'ABCDEFGHJKMN', key: null });
  });

  it('номер с бумаги — как parseDocumentNumber: регистр, пробелы, O вместо 0', () => {
    expect(parseVerifyLink(' abcd efgh jkmn ')).toEqual({ number: 'ABCDEFGHJKMN', key: null });
    expect(parseVerifyLink('O000-0000-0000')).toEqual({ number: '000000000000', key: null });
  });

  it('испорченный ключ — номер есть, ключа нет', () => {
    expect(parseVerifyLink('https://x/verify/ABCDEFGHJKMN#short')).toEqual({ number: 'ABCDEFGHJKMN', key: null });
  });

  it('мусор — null', () => {
    expect(parseVerifyLink('https://example.ru/')).toBeNull();
    expect(parseVerifyLink('')).toBeNull();
    expect(parseVerifyLink(`#${KEY}`)).toBeNull();
  });

  it('ключ из фрагмента адреса — с # и без, чужая длина и знаки — null', () => {
    expect(parseOriginalKey(`#${KEY}`)).toBe(KEY);
    expect(parseOriginalKey(KEY)).toBe(KEY);
    expect(parseOriginalKey('')).toBeNull();
    expect(parseOriginalKey(`${KEY}A`)).toBeNull();
    expect(parseOriginalKey('AbCdEfGhIjKlMnOpQr+/12')).toBeNull();
  });

  it('тело запроса оригинала — только ключ своего формата', () => {
    expect(reportOriginalRequestSchema.safeParse({ key: KEY }).success).toBe(true);
    expect(reportOriginalRequestSchema.safeParse({ key: 'x' }).success).toBe(false);
    expect(reportOriginalRequestSchema.safeParse({}).success).toBe(false);
  });
});
