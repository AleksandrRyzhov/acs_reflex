import { describe, expect, it } from 'bun:test';
import { personaListQuerySchema } from '../schemas/persona';
import {
  encodePersonaFilter,
  NO_POSITION,
  personaFilterQuerySchema,
  type PersonaFilter,
} from './filter';

const ID_A = '0b8f5a7e-3c1d-4e2f-9a6b-1c2d3e4f5a6b';
const ID_B = '7d6c5b4a-3e2f-4a1b-8c9d-0e1f2a3b4c5d';

function roundTrip(filter: PersonaFilter): PersonaFilter {
  return personaFilterQuerySchema.parse(encodePersonaFilter(filter));
}

describe('encodePersonaFilter / personaFilterQuerySchema', () => {
  describe('кодирование и обратный разбор дают исходный фильтр', () => {
    for (const mode of ['include', 'exclude'] as const) {
      it(`подразделения, ${mode}, без вложенных`, () => {
        const filter: PersonaFilter = { departments: { mode, ids: [ID_A, ID_B], withDescendants: false } };
        expect(roundTrip(filter)).toEqual(filter);
      });

      it(`подразделения, ${mode}, с вложенными`, () => {
        const filter: PersonaFilter = { departments: { mode, ids: [ID_A], withDescendants: true } };
        expect(roundTrip(filter)).toEqual(filter);
      });

      it(`должности, ${mode}`, () => {
        const filter: PersonaFilter = { positions: { mode, ids: [ID_A, ID_B] } };
        expect(roundTrip(filter)).toEqual(filter);
      });

      it(`группы доступа, ${mode}`, () => {
        const filter: PersonaFilter = { accessGroups: { mode, ids: [ID_B] } };
        expect(roundTrip(filter)).toEqual(filter);
      });
    }

    it('статусы срока', () => {
      const filter: PersonaFilter = { validity: ['expired', 'pending'] };
      expect(roundTrip(filter)).toEqual(filter);
    });

    it('фото и приговор терминала', () => {
      const filter: PersonaFilter = { photo: ['rejected', 'none'] };
      expect(roundTrip(filter)).toEqual(filter);
      expect(encodePersonaFilter(filter)).toEqual({ photo: 'rejected,none' });
    });

    it('все измерения сразу', () => {
      const filter: PersonaFilter = {
        departments: { mode: 'exclude', ids: [ID_A], withDescendants: true },
        positions: { mode: 'exclude', ids: [ID_B, NO_POSITION] },
        accessGroups: { mode: 'include', ids: [ID_A, ID_B] },
        validity: ['active'],
        photo: ['accepted'],
      };
      expect(roundTrip(filter)).toEqual(filter);
    });
  });

  it('читаемая форма параметров', () => {
    expect(
      encodePersonaFilter({
        departments: { mode: 'exclude', ids: [ID_A, ID_B], withDescendants: true },
        validity: ['expired', 'pending'],
      }),
    ).toEqual({ dep: `ex:${ID_A},${ID_B}`, depSub: '1', val: 'expired,pending' });
  });

  it('значение none — «без должности»', () => {
    expect(encodePersonaFilter({ positions: { mode: 'include', ids: [NO_POSITION, ID_A] } })).toEqual({
      pos: `in:none,${ID_A}`,
    });
    expect(personaFilterQuerySchema.parse({ pos: 'in:none' })).toEqual({
      positions: { mode: 'include', ids: [NO_POSITION] },
    });
  });

  it('пустой фильтр → пустой объект параметров', () => {
    expect(encodePersonaFilter({})).toEqual({});
    expect(personaFilterQuerySchema.parse({})).toEqual({});
  });

  describe('мусор → ошибка', () => {
    const garbage: Array<[string, Record<string, string>]> = [
      ['dep=xx:1', { dep: 'xx:1' }],
      ['dep=in:', { dep: 'in:' }],
      ['dep=in:не-uuid', { dep: 'in:не-uuid' }],
      ['dep без режима', { dep: ID_A }],
      ['grp=ex:none — none только для должностей', { grp: 'ex:none' }],
      ['val=soon', { val: 'soon' }],
      ['depSub=yes', { dep: `in:${ID_A}`, depSub: 'yes' }],
    ];

    for (const [name, params] of garbage) {
      it(name, () => {
        expect(personaFilterQuerySchema.safeParse(params).success).toBe(false);
      });
    }

    it('ошибка привязана к имени параметра', () => {
      const result = personaFilterQuerySchema.safeParse({ val: 'soon' });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['val']);
    });
  });

  it('personaListQuerySchema собирает параметры фильтра в filter', () => {
    const query = personaListQuerySchema.parse({ q: 'Иванов', dep: `ex:${ID_A}`, depSub: '1', val: 'expired' });
    expect(query.q).toBe('Иванов');
    expect(query.filter).toEqual({
      departments: { mode: 'exclude', ids: [ID_A], withDescendants: true },
      validity: ['expired'],
    });
    expect('dep' in query).toBe(false);
  });

  it('personaListQuerySchema без параметров фильтра — пустой filter', () => {
    expect(personaListQuerySchema.parse({}).filter).toEqual({});
  });

  it('personaListQuerySchema: dep=zz:1 → ошибка', () => {
    expect(personaListQuerySchema.safeParse({ dep: 'zz:1' }).success).toBe(false);
  });
});
