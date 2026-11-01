import { describe, expect, it } from 'bun:test';
import type { AppliedPersona, DesiredPersona, PersonaDivergence, TemplateDivergence } from './device-sync.repository';
import { planRound, type RoundBudget } from './round-planner';

const BIG: RoundBudget = { maxOperations: 1000, faceUploadCost: 3 };

function desired(terminalNo: number, overrides: Partial<DesiredPersona> = {}): DesiredPersona {
  return { terminalNo, templateNo: 3, userHash: `u${terminalNo}`, cardsHash: `c${terminalNo}`, faceKey: null, ...overrides };
}

const APPLIED: AppliedPersona = { userHash: 'old-u', cardsHash: 'old-c', faceKey: null, templateNo: 3 };

function add(id: string, no: number, overrides: Partial<DesiredPersona> = {}, applied: AppliedPersona | null = null): PersonaDivergence {
  return { kind: 'add', personaId: id, desired: desired(no, overrides), applied };
}

function change(
  id: string,
  no: number,
  flags: { user?: boolean; cards?: boolean; face?: boolean },
  overrides: Partial<DesiredPersona> = {},
  applied: AppliedPersona = APPLIED,
): PersonaDivergence {
  return {
    kind: 'change',
    personaId: id,
    desired: desired(no, overrides),
    applied,
    user: flags.user ?? false,
    cards: flags.cards ?? false,
    face: flags.face ?? false,
  };
}

function remove(id: string, no: number): PersonaDivergence {
  return { kind: 'delete', personaId: id, terminalNo: no, applied: APPLIED };
}

const write = (templateNo: number): TemplateDivergence => ({
  kind: 'write',
  templateNo,
  accessGroupId: `g${templateNo}`,
  scheduleId: `s${templateNo}`,
  desiredHash: `h${templateNo}`,
  appliedHash: null,
});

describe('planRound — фазы', () => {
  it('каждое расхождение попадает в свою фазу', () => {
    const plan = planRound(
      {
        personas: [
          remove('gone', 1),
          add('new', 2, { faceKey: 'f2' }),
          change('moved-card', 3, { cards: true }),
          change('new-face', 4, { face: true }, { faceKey: 'f4' }, { ...APPLIED, faceKey: 'f4-old' }),
          change('renamed', 5, { user: true }),
        ],
        templates: [write(4), { kind: 'retire', templateNo: 9, written: true, referenced: false }],
        hot: [],
      },
      BIG,
    );

    expect(plan.deletes).toEqual([{ personaId: 'gone', terminalNo: 1 }]);
    expect(plan.trims).toEqual([
      { personaId: 'moved-card', terminalNo: 3, cards: true, face: false },
      { personaId: 'new-face', terminalNo: 4, cards: false, face: true },
    ]);
    expect(plan.templates).toEqual([{ templateNo: 4, accessGroupId: 'g4', scheduleId: 's4', desiredHash: 'h4' }]);
    expect(plan.users.map((user) => [user.kind, user.personaId])).toEqual([
      ['change', 'renamed'],
      ['add', 'new'],
    ]);
    // In the order people were taken: changes before additions.
    expect(plan.cards.map((part) => part.personaId)).toEqual(['moved-card', 'new']);
    expect(plan.faces.map((part) => part.personaId)).toEqual(['new-face', 'new']);
    expect(plan.retire).toEqual([{ templateNo: 9, disable: true }]);
    expect(plan.deferred).toBe(0);
  });

  it('изменения UserInfo — раньше добавлений: изменение может отнимать доступ', () => {
    const plan = planRound({ personas: [add('a', 1), change('b', 2, { user: true }), add('c', 3)], templates: [], hot: [] }, BIG);
    expect(plan.users.map((user) => user.personaId)).toEqual(['b', 'a', 'c']);
  });

  it('снятое фото — лицо снимается в фазе 2 и не заливается', () => {
    const plan = planRound(
      { personas: [change('a', 1, { face: true }, { faceKey: null }, { ...APPLIED, faceKey: 'f' })], templates: [], hot: [] },
      BIG,
    );
    expect(plan.trims).toEqual([{ personaId: 'a', terminalNo: 1, cards: false, face: true }]);
    expect(plan.faces).toEqual([]);
  });

  it('первое фото — снимать нечего, только заливка', () => {
    const plan = planRound({ personas: [change('a', 1, { face: true }, { faceKey: 'f' })], templates: [], hot: [] }, BIG);
    expect(plan.trims).toEqual([]);
    expect(plan.faces.map((part) => part.personaId)).toEqual(['a']);
  });

  it('добавление после частичной попытки пишет только расходящиеся части', () => {
    const applied: AppliedPersona = { userHash: null, cardsHash: 'c1', faceKey: 'f1', templateNo: null };
    const plan = planRound({ personas: [add('a', 1, { faceKey: 'f1' }, applied)], templates: [], hot: [] }, BIG);
    expect(plan.users.map((user) => user.personaId)).toEqual(['a']);
    expect(plan.cards).toEqual([]);
    expect(plan.faces).toEqual([]);
  });

  it('отдельного «снять пин» нет: пин уходит в SetUp фазы 4', () => {
    const plan = planRound({ personas: [change('a', 1, { user: true })], templates: [], hot: [] }, BIG);
    expect(plan.trims).toEqual([]);
    expect(plan.users).toHaveLength(1);
  });
});

describe('planRound — выключение шаблонов', () => {
  it('шаблон, на который кто-то ссылается, в этом раунде не выключается', () => {
    const plan = planRound(
      {
        personas: [],
        templates: [
          { kind: 'retire', templateNo: 5, written: true, referenced: true },
          { kind: 'retire', templateNo: 6, written: false, referenced: false },
        ],
        hot: [],
      },
      BIG,
    );
    // 6 was never written: nothing to switch off, only the number to release.
    expect(plan.retire).toEqual([{ templateNo: 6, disable: false }]);
  });
});

describe('planRound — ограниченный раунд', () => {
  const budget: RoundBudget = { maxOperations: 4, faceUploadCost: 3 };

  it('людей — по бюджету; остальные ждут следующего раунда', () => {
    const personas = Array.from({ length: 10 }, (_, i) => add(`p${i}`, i + 1));
    // An add without a face is two operations: UserInfo and cards.
    const plan = planRound({ personas, templates: [], hot: [] }, budget);
    expect(plan.users.map((user) => user.personaId)).toEqual(['p0', 'p1']);
    expect(plan.deferred).toBe(8);
  });

  it('удаления и шаблоны не откладываются никогда', () => {
    const personas = [...Array.from({ length: 50 }, (_, i) => remove(`d${i}`, i + 1)), add('a', 100)];
    const templates = Array.from({ length: 20 }, (_, i) => write(i + 3));
    const plan = planRound({ personas, templates, hot: [] }, { maxOperations: 1, faceUploadCost: 3 });
    expect(plan.deletes).toHaveLength(50);
    expect(plan.templates).toHaveLength(20);
  });

  it('«горячие» — первыми, в порядке сигналов, даже если это добавления', () => {
    const personas = [change('c1', 1, { user: true }), change('c2', 2, { user: true }), add('hot-add', 3), add('hot-2', 4)];
    const plan = planRound({ personas, templates: [], hot: ['hot-2', 'missing', 'hot-add'] }, budget);
    expect(plan.users.map((user) => user.personaId).sort()).toEqual(['hot-2', 'hot-add']);
    expect(plan.deferred).toBe(2);
  });

  it('после «горячих» — изменения, затем добавления', () => {
    const personas = [add('a1', 1), change('c1', 2, { user: true }), add('a2', 3), change('c2', 4, { user: true })];
    const plan = planRound({ personas, templates: [], hot: [] }, { maxOperations: 3, faceUploadCost: 3 });
    expect(plan.users.map((user) => user.personaId)).toEqual(['c1', 'c2']);
  });

  it('человек целиком: не половина его частей', () => {
    const plan = planRound(
      { personas: [change('a', 1, { user: true }), add('b', 2, { faceKey: 'f' })], templates: [], hot: [] },
      budget,
    );
    // b costs 5 (user, cards, face 3): it does not fit after a — it is not cut in parts.
    expect(plan.users.map((user) => user.personaId)).toEqual(['a']);
    expect(plan.cards).toEqual([]);
    expect(plan.faces).toEqual([]);
  });

  it('на паузе после отказа — не в этом раунде (иначе он занял бы голову каждого раунда); удаление — всё равно', () => {
    const personas = [change('blocked', 1, { cards: true }), change('holder', 2, { cards: true }), remove('gone', 3)];
    const plan = planRound(
      { personas, templates: [], hot: ['blocked'], backoff: new Set(['blocked', 'gone']) },
      { maxOperations: 2, faceUploadCost: 3 },
    );
    expect(plan.cards.map((part) => part.personaId)).toEqual(['holder']);
    expect(plan.deletes.map((item) => item.personaId)).toEqual(['gone']);
    expect(plan.deferred).toBe(1);
  });

  it('первый человек идёт всегда, даже дороже бюджета — иначе его лицо не залить никогда', () => {
    const plan = planRound({ personas: [add('a', 1, { faceKey: 'f' })], templates: [], hot: [] }, { maxOperations: 1, faceUploadCost: 10 });
    expect(plan.faces.map((part) => part.personaId)).toEqual(['a']);
    expect(plan.deferred).toBe(0);
  });
});

describe('planRound — части, которые исполнитель ещё не пишет', () => {
  const NOTHING: { cards: boolean; faces: boolean } = { cards: false, faces: false };

  it('карты и лица без драйвера — ни урезаний, ни записи, ни места в бюджете', () => {
    const plan = planRound(
      {
        personas: [
          change('card-only', 1, { cards: true }),
          change('face-only', 2, { face: true }, { faceKey: 'f2' }, { ...APPLIED, faceKey: 'f2-old' }),
          add('new', 3, { faceKey: 'f3' }),
        ],
        templates: [],
        hot: [],
        writable: NOTHING,
      },
      { maxOperations: 1, faceUploadCost: 3 },
    );

    // Nothing to do for the first two, and nothing to wait for: not deferred either.
    expect(plan.trims).toEqual([]);
    expect(plan.cards).toEqual([]);
    expect(plan.faces).toEqual([]);
    expect(plan.users.map((user) => user.personaId)).toEqual(['new']);
    expect(plan.deferred).toBe(0);
  });

  it('изменение ФИО у человека с картой — только UserInfo', () => {
    const plan = planRound(
      { personas: [change('both', 1, { user: true, cards: true })], templates: [], hot: [], writable: NOTHING },
      BIG,
    );
    expect(plan.users.map((user) => user.personaId)).toEqual(['both']);
    expect(plan.trims).toEqual([]);
    expect(plan.cards).toEqual([]);
  });

  it('ждущие после отказа считаются отдельно: ещё один раунд их не возьмёт', () => {
    const plan = planRound(
      { personas: [add('a', 1), add('b', 2), add('c', 3)], templates: [], hot: [], backoff: new Set(['c']) },
      { maxOperations: 1, faceUploadCost: 3 },
    );
    expect(plan.deferred).toBe(2);
    expect(plan.waiting).toBe(1);
  });
});

describe('planRound — оставленные при принятии (шаг 221)', () => {
  /** `recordKeptPersons`: on the terminal, every part «written by something else», template number unknown. */
  const KEPT: AppliedPersona = { userHash: 'rewrite', cardsHash: 'rewrite', faceKey: 'rewrite', templateNo: null };
  const kept = (id: string, no: number) => change(id, no, { user: true, cards: true, face: true }, { faceKey: `f${no}` }, KEPT);

  it('пока свои не переписаны, шаблоны не пишутся: до переписи свой не проходит ни по старому номеру, ни по старой карте', () => {
    const budget: RoundBudget = { maxOperations: 6, faceUploadCost: 3 };
    const input = {
      personas: [kept('b', 2), kept('c', 3), kept('d', 4), add('e', 5, { faceKey: 'f5' })],
      templates: [write(3)],
      hot: [],
      holdTemplates: true,
    };

    const first = planRound(input, budget);
    // UserInfo and cards of the kept ones — the terminal's cards off first, the system's on.
    expect(first.templates).toEqual([]);
    expect(first.users.map((user) => user.personaId)).toEqual(['b', 'c']);
    expect(first.trims).toEqual([
      { personaId: 'b', terminalNo: 2, cards: true, face: false },
      { personaId: 'c', terminalNo: 3, cards: true, face: false },
    ]);
    expect(first.cards.map((part) => part.personaId)).toEqual(['b', 'c']);
    expect(first.faces).toEqual([]);
    expect(first.deferred).toBe(2);

    // The last of them rewritten (`countKeptPending` = 0): the templates, then the faces.
    const rewritten = (id: string, no: number) =>
      change(id, no, { face: true }, { faceKey: `f${no}` }, { ...KEPT, userHash: `u${no}`, cardsHash: `c${no}`, templateNo: 3 });
    const after = planRound({ ...input, personas: [rewritten('b', 2), add('e', 5, { faceKey: 'f5' })], holdTemplates: false }, BIG);
    expect(after.templates.map((template) => template.templateNo)).toEqual([3]);
    expect(after.trims).toEqual([{ personaId: 'b', terminalNo: 2, cards: false, face: true }]);
    expect(after.faces.map((part) => part.personaId)).toEqual(['b', 'e']);
  });

  it('свои — раньше остальных изменений и добавлений, после «горячих»', () => {
    const other = change('a', 1, { user: true });
    const plan = planRound({ personas: [other, kept('z', 9), add('e', 5)], templates: [], hot: [] }, { maxOperations: 3, faceUploadCost: 3 });
    expect(plan.users.map((user) => user.personaId)).toEqual(['z']);
  });

  it('своему терминал отказал по данным — его снимают с терминала, а не держат шаблоны всех', () => {
    const plan = planRound({ personas: [kept('b', 2), kept('c', 3)], templates: [], hot: [], refused: new Set(['b']) }, BIG);
    expect(plan.deletes).toEqual([{ personaId: 'b', terminalNo: 2 }]);
    expect(plan.users.map((user) => user.personaId)).toEqual(['c']);
  });

  it('без карт у исполнителя — только UserInfo', () => {
    const plan = planRound({ personas: [kept('b', 2)], templates: [], hot: [], writable: { cards: false, faces: true } }, BIG);
    expect(plan.users.map((user) => user.personaId)).toEqual(['b']);
    expect(plan.trims).toEqual([]);
    expect(plan.cards).toEqual([]);
    expect(plan.faces).toEqual([]);
  });
});
