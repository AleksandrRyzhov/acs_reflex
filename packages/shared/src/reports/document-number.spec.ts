import { describe, expect, it } from 'bun:test';
import {
  DOCUMENT_NUMBER_PATTERN,
  formatDocumentNumber,
  generateDocumentNumber,
  parseDocumentNumber,
} from './document-number';

describe('номер документа отчёта', () => {
  describe('generateDocumentNumber', () => {
    it('нули — двенадцать нулей, единицы — двенадцать Z', () => {
      expect(generateDocumentNumber(new Uint8Array(8))).toBe('000000000000');
      expect(generateDocumentNumber(new Uint8Array(8).fill(0xff))).toBe('ZZZZZZZZZZZZ');
    });

    it('берутся 60 старших бит: младшие 4 бита последнего байта не влияют', () => {
      const bytes = Uint8Array.from([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0]);
      const same = Uint8Array.from([0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xff]);
      expect(generateDocumentNumber(bytes)).toBe(generateDocumentNumber(same));
      // 0x123456789abcdef >> 0 по 5 бит: 00010 01000 11010 00101 01100 11110 00100 11010 10111 10011 01111 01111
      expect(generateDocumentNumber(bytes)).toBe('28T5CY4TQKFF');
    });

    it('случайные байты дают номер из алфавита Крокфорда', () => {
      for (let index = 0; index < 200; index++) {
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        expect(generateDocumentNumber(bytes)).toMatch(DOCUMENT_NUMBER_PATTERN);
      }
    });

    it('не 8 байт — ошибка разработчика', () => {
      expect(() => generateDocumentNumber(new Uint8Array(7))).toThrow();
    });
  });

  it('formatDocumentNumber делит на три группы по четыре', () => {
    expect(formatDocumentNumber('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
  });

  describe('parseDocumentNumber', () => {
    it('номер как есть и в формате с дефисами', () => {
      expect(parseDocumentNumber('ABCDEFGHJKMN')).toBe('ABCDEFGHJKMN');
      expect(parseDocumentNumber('ABCD-EFGH-JKMN')).toBe('ABCDEFGHJKMN');
    });

    it('регистр не важен, пробелы и дефисы игнорируются', () => {
      expect(parseDocumentNumber('  abcd efgh-jkmn ')).toBe('ABCDEFGHJKMN');
      expect(parseDocumentNumber('ab-cd-ef-gh-jk-mn')).toBe('ABCDEFGHJKMN');
    });

    it('I и L читаются как 1, O — как 0', () => {
      expect(parseDocumentNumber('IL0O-1111-0000')).toBe('110011110000');
      expect(parseDocumentNumber('il0o11110000')).toBe('110011110000');
    });

    it('U, посторонние символы, короче или длиннее 12 — null', () => {
      expect(parseDocumentNumber('ABCD-EFGH-JKMU')).toBeNull();
      expect(parseDocumentNumber('ABCD-EFGH-JKM!')).toBeNull();
      expect(parseDocumentNumber('ABCD-EFGH-JKM')).toBeNull();
      expect(parseDocumentNumber('ABCD-EFGH-JKMNP')).toBeNull();
      expect(parseDocumentNumber('АБВГ-ЕЖЗИ-КЛМН')).toBeNull();
      expect(parseDocumentNumber('')).toBeNull();
    });
  });
});
