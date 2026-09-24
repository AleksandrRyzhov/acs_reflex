import { describe, expect, it } from 'bun:test';
import { assignPlateSchema } from '../schemas/persona-plate';
import { normalizePlateNumber } from './plate';

/**
 * Уникальный индекс стоит на нормализованной форме — эти тесты важнее
 * всех остальных тестов шага 66.
 */
describe('normalizePlateNumber', () => {
  const cases: Array<[string, string, string | null]> = [
    ['кириллица → латиница', 'А123ВС77', 'A123BC77'],
    ['строчные буквы', 'а123вс77', 'A123BC77'],
    ['пробелы и дефисы', ' а 123 вс-77 ', 'A123BC77'],
    ['смешанный ввод', 'A123вс77', 'A123BC77'],
    ['регион из трёх цифр', 'М001ММ777', 'M001MM777'],
    ['все 12 букв таблицы', 'АВЕКМНОРСТУХ', 'ABEKMHOPCTYX'],
    ['латиница не меняется', 'A123BC77', 'A123BC77'],
    ['строчная латиница', 'a123bc77', 'A123BC77'],
    ['иностранный номер без букв', '1234567', '1234567'],
    ['кириллица вне таблицы', 'Д123ДД77', null],
    ['Ё', 'Ё123ВС77', null],
    ['пустая строка', '', null],
    ['только пробелы', '   ', null],
    ['короче 3 символов', 'А1', null],
    ['длиннее 12 символов', 'А123ВС77712345', null],
    ['посторонние символы', 'А123/ВС77', null],
    ['латиница с диакритикой', 'É123BC77', null],
  ];

  for (const [name, raw, expected] of cases) {
    it(`${name}: '${raw}' → ${expected === null ? 'null' : `'${expected}'`}`, () => {
      expect(normalizePlateNumber(raw)).toBe(expected);
    });
  }

  it('кириллическая О — латинская буква O, а не ноль', () => {
    expect(normalizePlateNumber('О000ОО77')).toBe('O000OO77');
    expect(normalizePlateNumber('О000ОО77')).not.toBe(normalizePlateNumber('0000O077'));
  });

  it('нормальная форма нормализуется в себя', () => {
    const once = normalizePlateNumber('в 777 ор-197')!;
    expect(normalizePlateNumber(once)).toBe(once);
  });
});

describe('assignPlateSchema', () => {
  it('хранит обрезанный ввод оператора, а не нормальную форму', () => {
    expect(assignPlateSchema.parse({ number: '  а 123 вс-77 ' }).number).toBe('а 123 вс-77');
  });

  it('отклоняет номер с буквами вне таблицы и слишком длинный ввод', () => {
    expect(assignPlateSchema.safeParse({ number: 'Д123ДД77' }).success).toBe(false);
    expect(assignPlateSchema.safeParse({ number: 'А 1 2 3 В С 7 7 7 - - -' }).success).toBe(false);
  });
});
