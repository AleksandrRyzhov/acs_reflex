import { describe, expect, it } from 'bun:test';
import type { AppliedPersona, DesiredPersona, PersonaDivergence, TemplateDivergence } from './device-sync.repository';
import { ALL_PARTS_WRITABLE } from './round-planner';
import { syncQueueOf } from './sync-queue';

function desired(terminalNo: number, overrides: Partial<DesiredPersona> = {}): DesiredPersona {
  return { terminalNo, templateNo: 3, userHash: `u${terminalNo}`, cardsHash: `c${terminalNo}`, faceKey: null, ...overrides };
}

const APPLIED: AppliedPersona = { userHash: 'old-u', cardsHash: 'old-c', faceKey: null, templateNo: 3 };

const add = (id: string, no: number, overrides: Partial<DesiredPersona> = {}): PersonaDivergence => ({
  kind: 'add',
  personaId: id,
  desired: desired(no, overrides),
  applied: null,
});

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

const remove = (id: string, no: number): PersonaDivergence => ({ kind: 'delete', personaId: id, terminalNo: no, applied: APPLIED });

const write = (templateNo: number): TemplateDivergence => ({
  kind: 'write',
  templateNo,
  accessGroupId: `g${templateNo}`,
  scheduleId: `s${templateNo}`,
  desiredHash: `h${templateNo}`,
  appliedHash: null,
});

describe('syncQueueOf — очередь по фазам', () => {
  it('каждое расхождение — в своей фазе, без бюджета раунда', () => {
    // Больше, чем влезает в раунд (10 операций): очередь — всё расхождение, а не один раунд.
    const additions = Array.from({ length: 30 }, (_, i) => add(`new-${i}`, 100 + i));
    const queue = syncQueueOf({
      personas: [
        remove('gone', 1),
        ...additions,
        change('renamed', 2, { user: true }),
        change('card', 3, { cards: true }),
        change('photo', 4, { face: true }, { faceKey: 'f4' }, { ...APPLIED, faceKey: 'f4-old' }),
        // Фото удалили: лицо только снимается — это тоже работа фазы лиц.
        change('no-photo', 5, { face: true }, { faceKey: null }, { ...APPLIED, faceKey: 'f5-old' }),
      ],
      templates: [
        write(4),
        { kind: 'retire', templateNo: 9, written: true, referenced: false },
        // На выводимый шаблон ещё ссылаются — в этом раунде он не выключается.
        { kind: 'retire', templateNo: 10, written: true, referenced: true },
      ],
      waiting: new Set(),
      writable: ALL_PARTS_WRITABLE,
    });

    expect(queue).toEqual({
      deletes: 1,
      templates: 1,
      changes: 1,
      additions: 30,
      // Добавлению карты пишутся всегда — хэш пустого набора тоже запись (ADR-0019, п. 30).
      cards: 31,
      faces: 2,
      retire: 1,
      waiting: 0,
    });
  });

  it('ждущие после отказа — отдельно, не в фазах; удаление не ждёт никогда', () => {
    const queue = syncQueueOf({
      personas: [add('refused', 1), change('conflict', 2, { user: true }), remove('gone', 3), add('fine', 4)],
      templates: [],
      waiting: new Set(['refused', 'conflict', 'gone']),
      writable: ALL_PARTS_WRITABLE,
    });
    expect(queue.waiting).toBe(2);
    expect(queue.additions).toBe(1);
    expect(queue.changes).toBe(0);
    expect(queue.deletes).toBe(1);
  });

  it('терминал без библиотеки лиц — лиц в очереди нет, а не «0»', () => {
    const queue = syncQueueOf({
      personas: [add('with-photo', 1, { faceKey: 'f1' })],
      templates: [],
      waiting: new Set(),
      writable: { cards: true, faces: false },
    });
    expect(queue.faces).toBeNull();
    expect(queue.additions).toBe(1);
  });

  it('всё сошлось — пустая очередь', () => {
    expect(syncQueueOf({ personas: [], templates: [], waiting: new Set(), writable: ALL_PARTS_WRITABLE })).toEqual({
      deletes: 0,
      templates: 0,
      changes: 0,
      additions: 0,
      cards: 0,
      faces: 0,
      retire: 0,
      waiting: 0,
    });
  });
});
