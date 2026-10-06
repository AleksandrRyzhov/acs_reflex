import { describe, expect, it } from 'bun:test';
import { NO_POSITION } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { buildPersonaFilterWhere } from './persona-filter.where';

const A = '0b8f5a7e-3c1d-4e2f-9a6b-1c2d3e4f5a6b';
const B = '7d6c5b4a-3e2f-4a1b-8c9d-0e1f2a3b4c5d';
const TODAY = '2026-06-15';
const T = new Date('2026-06-15T00:00:00.000Z');

describe('buildPersonaFilterWhere — структура условия', () => {
  it('пустой фильтр — пустое условие', () => {
    expect(buildPersonaFilterWhere({}, { today: TODAY })).toEqual({});
  });

  describe('подразделения', () => {
    it('include — departmentId in', () => {
      expect(
        buildPersonaFilterWhere({ departments: { mode: 'include', ids: [A], withDescendants: false } }, { today: TODAY }),
      ).toEqual({ AND: [{ departmentId: { in: [A] } }] });
    });

    it('exclude — departmentId notIn', () => {
      expect(
        buildPersonaFilterWhere({ departments: { mode: 'exclude', ids: [A], withDescendants: false } }, { today: TODAY }),
      ).toEqual({ AND: [{ departmentId: { notIn: [A] } }] });
    });

    it('раскрытые id из resolved заменяют ids фильтра', () => {
      expect(
        buildPersonaFilterWhere(
          { departments: { mode: 'exclude', ids: [A], withDescendants: true } },
          { today: TODAY, departmentIds: [A, B] },
        ),
      ).toEqual({ AND: [{ departmentId: { notIn: [A, B] } }] });
    });
  });

  describe('группы доступа', () => {
    it('include — accessGroupId in', () => {
      expect(buildPersonaFilterWhere({ accessGroups: { mode: 'include', ids: [A, B] } }, { today: TODAY })).toEqual({
        AND: [{ accessGroupId: { in: [A, B] } }],
      });
    });

    it('exclude — accessGroupId notIn', () => {
      expect(buildPersonaFilterWhere({ accessGroups: { mode: 'exclude', ids: [A] } }, { today: TODAY })).toEqual({
        AND: [{ accessGroupId: { notIn: [A] } }],
      });
    });
  });

  describe('должности', () => {
    const cases: Array<[string, 'include' | 'exclude', string[], Prisma.PersonaWhereInput]> = [
      ['include, без none', 'include', [A], { positionId: { in: [A] } }],
      ['exclude, без none — пропускает NULL', 'exclude', [A], { OR: [{ positionId: { notIn: [A] } }, { positionId: null }] }],
      ['include, только none', 'include', [NO_POSITION], { positionId: null }],
      ['exclude, только none', 'exclude', [NO_POSITION], { positionId: { not: null } }],
      ['include, none + id', 'include', [NO_POSITION, A], { OR: [{ positionId: { in: [A] } }, { positionId: null }] }],
      [
        'exclude, none + id',
        'exclude',
        [A, NO_POSITION],
        { AND: [{ positionId: { not: null } }, { positionId: { notIn: [A] } }] },
      ],
    ];

    for (const [name, mode, ids, expected] of cases) {
      it(name, () => {
        expect(buildPersonaFilterWhere({ positions: { mode, ids } }, { today: TODAY })).toEqual({ AND: [expected] });
      });
    }
  });

  describe('статусы срока', () => {
    it('active — NULL пропускается с обеих сторон', () => {
      expect(buildPersonaFilterWhere({ validity: ['active'] }, { today: TODAY })).toEqual({
        AND: [
          {
            OR: [
              {
                AND: [
                  { OR: [{ validFrom: null }, { validFrom: { lte: T } }] },
                  { OR: [{ validUntil: null }, { validUntil: { gte: T } }] },
                ],
              },
            ],
          },
        ],
      });
    });

    it('pending и expired — через OR', () => {
      expect(buildPersonaFilterWhere({ validity: ['pending', 'expired'] }, { today: TODAY })).toEqual({
        AND: [{ OR: [{ validFrom: { gt: T } }, { validUntil: { lt: T } }] }],
      });
    });
  });

  describe('фото (приговор терминала)', () => {
    it('нет фото — строки фото нет; остальное — по terminal_verdict, через OR', () => {
      expect(buildPersonaFilterWhere({ photo: ['none', 'accepted'] }, { today: TODAY })).toEqual({
        AND: [{ OR: [{ photo: { is: null } }, { photo: { is: { terminalVerdict: 'accepted' } } }] }],
      });
    });

    it('«не подходит» — и помеченное фото, и удалённое после отказа терминала', () => {
      expect(buildPersonaFilterWhere({ photo: ['rejected'] }, { today: TODAY })).toEqual({
        AND: [
          {
            OR: [
              { OR: [{ photo: { is: { terminalVerdict: 'rejected' } } }, { photoDiscard: { isNot: null } }] },
            ],
          },
        ],
      });
    });
  });

  it('измерения — через AND', () => {
    expect(
      buildPersonaFilterWhere(
        {
          departments: { mode: 'include', ids: [A], withDescendants: false },
          accessGroups: { mode: 'exclude', ids: [B] },
        },
        { today: TODAY },
      ),
    ).toEqual({ AND: [{ departmentId: { in: [A] } }, { accessGroupId: { notIn: [B] } }] });
  });
});
