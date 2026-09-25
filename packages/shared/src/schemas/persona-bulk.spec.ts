import { describe, expect, it } from 'bun:test';
import {
  BULK_MAX_CONDITIONS,
  bulkOperationSchema,
  bulkPreviewRequestSchema,
  groupBulkConditions,
  type BulkCondition,
} from './persona-bulk';
import { setupZodLocale } from './setup';

setupZodLocale();

const GROUP_ID = '22222222-2222-2222-8222-222222222222';

function condition(join: 'and' | 'or', id: string): BulkCondition {
  return { join, negate: false, field: 'accessGroup', ids: [id] };
}

const A = condition('and', '00000000-0000-4000-8000-00000000000a');
const B_AND = condition('and', '00000000-0000-4000-8000-00000000000b');
const B_OR = condition('or', '00000000-0000-4000-8000-00000000000b');
const C_AND = condition('and', '00000000-0000-4000-8000-00000000000c');
const C_OR = condition('or', '00000000-0000-4000-8000-00000000000c');

describe('groupBulkConditions', () => {
  it('одно условие — одна группа', () => {
    expect(groupBulkConditions([A])).toEqual([[A]]);
  });

  it('«A и B» — одна группа', () => {
    expect(groupBulkConditions([A, B_AND])).toEqual([[A, B_AND]]);
  });

  it('«A или B» — две группы', () => {
    expect(groupBulkConditions([A, B_OR])).toEqual([[A], [B_OR]]);
  });

  it('«A и B или C» → [[A, B], [C]]', () => {
    expect(groupBulkConditions([A, B_AND, C_OR])).toEqual([[A, B_AND], [C_OR]]);
  });

  it('«A или B и C» → [[A], [B, C]]', () => {
    expect(groupBulkConditions([A, B_OR, C_AND])).toEqual([[A], [B_OR, C_AND]]);
  });
});

describe('bulkPreviewRequestSchema', () => {
  const operation = { kind: 'accessGroup', accessGroupId: GROUP_ID };

  it('принимает корректный запрос', () => {
    expect(bulkPreviewRequestSchema.safeParse({ conditions: [A, B_OR], operation }).success).toBe(true);
  });

  it('пустой список условий — отклоняется', () => {
    expect(bulkPreviewRequestSchema.safeParse({ conditions: [], operation }).success).toBe(false);
  });

  it('у первого условия join: or — отклоняется с путём на join', () => {
    const result = bulkPreviewRequestSchema.safeParse({ conditions: [B_OR], operation });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['conditions', 0, 'join']);
  });

  it(`${BULK_MAX_CONDITIONS + 1} условий — отклоняется`, () => {
    const conditions = [A, ...Array.from({ length: BULK_MAX_CONDITIONS }, () => B_AND)];
    expect(bulkPreviewRequestSchema.safeParse({ conditions, operation }).success).toBe(false);
  });

  it('неизвестный kind — отклоняется', () => {
    expect(bulkPreviewRequestSchema.safeParse({ conditions: [A], operation: { kind: 'rename' } }).success).toBe(false);
  });
});

describe('bulkOperationSchema — срок доступа', () => {
  it('обе даты keep — отклоняется', () => {
    const result = bulkOperationSchema.safeParse({
      kind: 'validity',
      validFrom: { mode: 'keep' },
      validUntil: { mode: 'keep' },
    });
    expect(result.success).toBe(false);
  });

  it('set с началом позже конца — отклоняется с путём validUntil', () => {
    const result = bulkOperationSchema.safeParse({
      kind: 'validity',
      validFrom: { mode: 'set', date: '2026-06-02' },
      validUntil: { mode: 'set', date: '2026-06-01' },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['validUntil']);
  });

  it('дата 2038-01-01 — отклоняется', () => {
    const result = bulkOperationSchema.safeParse({
      kind: 'validity',
      validFrom: { mode: 'keep' },
      validUntil: { mode: 'set', date: '2038-01-01' },
    });
    expect(result.success).toBe(false);
  });

  it('одна дата keep, другая set — принимается: итог проверит план', () => {
    const result = bulkOperationSchema.safeParse({
      kind: 'validity',
      validFrom: { mode: 'keep' },
      validUntil: { mode: 'set', date: '2026-05-01' },
    });
    expect(result.success).toBe(true);
  });

  it('удаление — принимается', () => {
    expect(bulkOperationSchema.safeParse({ kind: 'delete' }).success).toBe(true);
  });
});
