import { describe, expect, it } from 'bun:test';
import { NO_POSITION } from '@reflex/shared';
import { bulkConditionToFilter } from './bulk-condition';

const ID = '00000000-0000-4000-8000-000000000001';
const base = { join: 'and', negate: false } as const;
const negated = { join: 'and', negate: true } as const;

describe('bulkConditionToFilter', () => {
  it('группа доступа — include / exclude', () => {
    expect(bulkConditionToFilter({ ...base, field: 'accessGroup', ids: [ID] })).toEqual({
      accessGroups: { mode: 'include', ids: [ID] },
    });
    expect(bulkConditionToFilter({ ...negated, field: 'accessGroup', ids: [ID] })).toEqual({
      accessGroups: { mode: 'exclude', ids: [ID] },
    });
  });

  it('подразделение — include / exclude, withDescendants переносится', () => {
    expect(bulkConditionToFilter({ ...base, field: 'department', ids: [ID], withDescendants: true })).toEqual({
      departments: { mode: 'include', ids: [ID], withDescendants: true },
    });
    expect(bulkConditionToFilter({ ...negated, field: 'department', ids: [ID], withDescendants: false })).toEqual({
      departments: { mode: 'exclude', ids: [ID], withDescendants: false },
    });
  });

  it('должность — include / exclude, включая «без должности»', () => {
    expect(bulkConditionToFilter({ ...base, field: 'position', ids: [ID, NO_POSITION] })).toEqual({
      positions: { mode: 'include', ids: [ID, NO_POSITION] },
    });
    expect(bulkConditionToFilter({ ...negated, field: 'position', ids: [ID] })).toEqual({
      positions: { mode: 'exclude', ids: [ID] },
    });
  });

  it('срок — как есть без отрицания', () => {
    expect(bulkConditionToFilter({ ...base, field: 'validity', statuses: ['expired'] })).toEqual({
      validity: ['expired'],
    });
  });

  it('срок НЕ истёк → действует или ещё не начался', () => {
    expect(bulkConditionToFilter({ ...negated, field: 'validity', statuses: ['expired'] })).toEqual({
      validity: ['active', 'pending'],
    });
  });

  it('срок НЕ (действует, истёк) → только pending', () => {
    expect(bulkConditionToFilter({ ...negated, field: 'validity', statuses: ['active', 'expired'] })).toEqual({
      validity: ['pending'],
    });
  });

  it('срок НЕ (все три) → null: не подходит никто', () => {
    expect(
      bulkConditionToFilter({ ...negated, field: 'validity', statuses: ['active', 'pending', 'expired'] }),
    ).toBeNull();
  });
});
