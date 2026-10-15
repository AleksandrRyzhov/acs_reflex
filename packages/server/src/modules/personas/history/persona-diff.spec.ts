import { describe, expect, it } from 'bun:test';
import { diffPersona } from './persona-diff';
import type { PersonaLabels } from './persona-labels';
import type { PersonaState } from './persona-state';

const labels: PersonaLabels = {
  department: (id) => `department:${id}`,
  position: (id) => `position:${id}`,
  accessGroup: (id) => `group:${id}`,
};

const base: PersonaState = {
  lastName: 'Иванов',
  firstName: 'Иван',
  middleName: 'Иванович',
  gender: 'male',
  personnelNumber: 'T-1',
  departmentId: 'd1',
  positionId: 'p1',
  accessGroupId: 'g1',
  phone: '+79990000000',
  email: null,
  telegram: null,
  note: 'Заметка',
  validFrom: '2026-01-01',
  validUntil: '2026-12-31',
};

describe('diffPersona', () => {
  it('без изменений — пустой список', () => {
    expect(diffPersona(base, { ...base }, labels)).toEqual([]);
  });

  it('одно поле', () => {
    expect(diffPersona(base, { ...base, phone: '111' }, labels)).toEqual([
      { field: 'phone', before: '+79990000000', after: '111' },
    ]);
  });

  it('несколько полей — в порядке PERSONA_HISTORY_FIELDS, а не в порядке объявления в PersonaState', () => {
    // В PersonaState accessGroupId объявлен после positionId, а validUntil — последним;
    // здесь меняем их вместе с фамилией и подразделением.
    const changes = diffPersona(
      base,
      { ...base, validUntil: '2027-01-01', accessGroupId: 'g2', lastName: 'Петров', departmentId: 'd2' },
      labels,
    );
    expect(changes.map((change) => change.field)).toEqual(['lastName', 'department', 'accessGroup', 'validUntil']);
  });

  it('пусто → значение и значение → пусто', () => {
    const changes = diffPersona(
      { ...base, middleName: null, positionId: 'p1' },
      { ...base, middleName: 'Петрович', positionId: null },
      labels,
    );
    expect(changes).toEqual([
      { field: 'middleName', before: null, after: 'Петрович' },
      { field: 'position', before: 'position:p1', after: null },
    ]);
  });

  it('создание: только непустые поля, у всех before: null', () => {
    const changes = diffPersona(null, { ...base, middleName: null, phone: null, validFrom: null }, labels);
    expect(changes.map((change) => change.field)).toEqual([
      'lastName',
      'firstName',
      'gender',
      'personnelNumber',
      'department',
      'position',
      'accessGroup',
      'note',
      'validUntil',
    ]);
    expect(changes.every((change) => change.before === null)).toBe(true);
    expect(changes.find((change) => change.field === 'department')?.after).toBe('department:d1');
  });

  it('ссылки сравниваются по id, а не по подписи', () => {
    const sameLabel: PersonaLabels = { ...labels, department: () => 'Завод / Склад' };
    expect(diffPersona(base, { ...base, departmentId: 'd2' }, sameLabel)).toEqual([
      { field: 'department', before: 'Завод / Склад', after: 'Завод / Склад' },
    ]);
  });

  it('пол — подписью из словаря: «Мужской» → «Женский»', () => {
    expect(diffPersona(base, { ...base, gender: 'female' }, labels)).toEqual([
      { field: 'gender', before: 'Мужской', after: 'Женский' },
    ]);
  });

  it('даты сравниваются и отдаются строками ГГГГ-ММ-ДД', () => {
    expect(diffPersona(base, { ...base, validFrom: '2026-02-01' }, labels)).toEqual([
      { field: 'validFrom', before: '2026-01-01', after: '2026-02-01' },
    ]);
  });
});
