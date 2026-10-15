import { describe, expect, it } from 'bun:test';
import type { PersonaState } from '../history/persona-state';
import { applyBulkOperation } from './bulk-operation';

const GROUP = '00000000-0000-4000-8000-000000000001';
const DEPARTMENT = '00000000-0000-4000-8000-000000000002';
const POSITION = '00000000-0000-4000-8000-000000000003';

const state: PersonaState = {
  lastName: 'Иванов',
  firstName: 'Иван',
  middleName: null,
  gender: 'male',
  personnelNumber: null,
  departmentId: 'dep-before',
  positionId: 'pos-before',
  accessGroupId: 'group-before',
  phone: null,
  email: null,
  telegram: null,
  note: null,
  validFrom: '2026-01-01',
  validUntil: '2026-12-31',
};

describe('applyBulkOperation', () => {
  it('группа доступа', () => {
    expect(applyBulkOperation(state, { kind: 'accessGroup', accessGroupId: GROUP })).toEqual({
      ...state,
      accessGroupId: GROUP,
    });
  });

  it('подразделение', () => {
    expect(applyBulkOperation(state, { kind: 'department', departmentId: DEPARTMENT })).toEqual({
      ...state,
      departmentId: DEPARTMENT,
    });
  });

  it('должность — установить и снять', () => {
    expect(applyBulkOperation(state, { kind: 'position', positionId: POSITION })).toEqual({
      ...state,
      positionId: POSITION,
    });
    expect(applyBulkOperation(state, { kind: 'position', positionId: null })).toEqual({ ...state, positionId: null });
  });

  it('срок — keep оставляет прежнее, set ставит дату', () => {
    expect(
      applyBulkOperation(state, {
        kind: 'validity',
        validFrom: { mode: 'keep' },
        validUntil: { mode: 'set', date: '2027-06-30' },
      }),
    ).toEqual({ ...state, validUntil: '2027-06-30' });
  });

  it('срок — clear снимает ограничение', () => {
    expect(
      applyBulkOperation(state, { kind: 'validity', validFrom: { mode: 'clear' }, validUntil: { mode: 'keep' } }),
    ).toEqual({ ...state, validFrom: null });
  });

  it('исходное состояние не меняется', () => {
    const copy = { ...state };
    applyBulkOperation(state, { kind: 'accessGroup', accessGroupId: GROUP });
    expect(state).toEqual(copy);
  });
});
