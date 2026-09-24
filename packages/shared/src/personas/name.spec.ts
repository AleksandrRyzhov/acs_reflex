import { describe, expect, it } from 'bun:test';
import { normalizePersonaName, normalizeSearchText, personaFullName } from './name';

describe('personaFullName', () => {
  it('собирает ФИО с отчеством', () => {
    expect(personaFullName({ lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович' })).toBe(
      'Иванов Иван Иванович',
    );
  });

  it('без отчества — только фамилия и имя', () => {
    expect(personaFullName({ lastName: 'Иванов', firstName: 'Иван', middleName: null })).toBe('Иванов Иван');
  });

  it('без отчества (undefined)', () => {
    expect(personaFullName({ lastName: 'Иванов', firstName: 'Иван' })).toBe('Иванов Иван');
  });

  it('пустая строка отчества не даёт лишнего пробела', () => {
    expect(personaFullName({ lastName: 'Иванов', firstName: 'Иван', middleName: '' })).toBe('Иванов Иван');
  });
});

describe('normalizePersonaName', () => {
  it('нижний регистр, ё → е', () => {
    expect(normalizePersonaName({ lastName: 'Фёдоров', firstName: 'Иван', middleName: null })).toBe(
      'федоров иван',
    );
  });

  it('лишние пробелы схлопываются', () => {
    expect(normalizePersonaName({ lastName: '  Иванов', firstName: 'Иван ', middleName: '  Иванович  ' })).toBe(
      'иванов иван иванович',
    );
  });

  it('дефис в фамилии сохраняется', () => {
    expect(normalizePersonaName({ lastName: 'Петров-Водкин', firstName: 'Кузьма', middleName: null })).toBe(
      'петров-водкин кузьма',
    );
  });
});

describe('normalizeSearchText', () => {
  it('нормализует произвольную строку поиска', () => {
    expect(normalizeSearchText('  ФЁДОР ')).toBe('федор');
  });

  it('заглавная Ё тоже заменяется', () => {
    expect(normalizeSearchText('Ёж')).toBe('еж');
  });
});
