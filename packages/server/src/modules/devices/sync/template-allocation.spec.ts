import { describe, expect, it } from 'bun:test';
import { planTemplateAllocation, type TemplateRow } from './template-allocation';

const RANGE = { first: 3, last: 128 };

function row(templateNo: number, accessGroupId: string | null, extra: Partial<TemplateRow> = {}): TemplateRow {
  return { templateNo, accessGroupId, state: 'active', applied: true, referenced: false, ...extra };
}

describe('planTemplateAllocation — номера шаблонов на устройстве', () => {
  it('первая группа получает первый номер диапазона — заводские 1 и 2 не выдаются', () => {
    const plan = planTemplateAllocation([], ['g1'], RANGE);

    expect(plan.create).toEqual([{ templateNo: 3, accessGroupId: 'g1' }]);
    expect(plan.assigned.get('g1')).toBe(3);
  });

  it('выдаётся наименьший свободный номер, дыры заполняются', () => {
    const plan = planTemplateAllocation([row(3, 'g1'), row(5, 'g2')], ['g1', 'g2', 'g3', 'g4'], RANGE);

    expect(plan.create).toEqual([
      { templateNo: 4, accessGroupId: 'g3' },
      { templateNo: 6, accessGroupId: 'g4' },
    ]);
    expect(plan.update).toEqual([]);
  });

  it('группа с номером его сохраняет — ничего не меняется', () => {
    const plan = planTemplateAllocation([row(7, 'g1')], ['g1'], RANGE);

    expect(plan).toMatchObject({ update: [], release: [], create: [], exhausted: [] });
    expect(plan.assigned.get('g1')).toBe(7);
  });

  it('группа ушла с устройства — номер выводится, группа при нём остаётся', () => {
    const plan = planTemplateAllocation([row(3, 'g1')], [], RANGE);

    expect(plan.update).toEqual([{ templateNo: 3, state: 'retiring', accessGroupId: 'g1', resetApplied: false }]);
    expect(plan.release).toEqual([]);
  });

  it('выводимый номер не выдаётся другой группе, пока строка есть', () => {
    const plan = planTemplateAllocation([row(3, 'g1', { state: 'retiring' })], ['g2'], RANGE);

    expect(plan.create).toEqual([{ templateNo: 4, accessGroupId: 'g2' }]);
  });

  it('выводимый номер, на который ссылается применённый человек, не освобождается даже без записи на терминал', () => {
    const plan = planTemplateAllocation([row(3, 'g1', { applied: false, referenced: true })], ['g2'], RANGE);

    expect(plan.release).toEqual([]);
    expect(plan.create).toEqual([{ templateNo: 4, accessGroupId: 'g2' }]);
  });

  it('номер, так и не записанный на терминал, освобождается сразу и выдаётся снова', () => {
    const plan = planTemplateAllocation([row(3, 'g1', { applied: false })], ['g2'], RANGE);

    expect(plan.release).toEqual([3]);
    expect(plan.create).toEqual([{ templateNo: 3, accessGroupId: 'g2' }]);
  });

  it('группа вернулась до конца вывода — прежний номер реактивируется, применённое забывается', () => {
    const plan = planTemplateAllocation([row(9, 'g1', { state: 'retiring' })], ['g1'], RANGE);

    expect(plan.update).toEqual([{ templateNo: 9, state: 'active', accessGroupId: 'g1', resetApplied: true }]);
    expect(plan.create).toEqual([]);
    expect(plan.assigned.get('g1')).toBe(9);
  });

  it('группу удалили (ссылка обнулена) — номер выводится и не реактивируется', () => {
    const plan = planTemplateAllocation([row(3, null)], [], RANGE);

    expect(plan.update).toEqual([{ templateNo: 3, state: 'retiring', accessGroupId: null, resetApplied: false }]);
  });

  it('номер вне нового диапазона выводится, группа получает новый номер', () => {
    const plan = planTemplateAllocation([row(100, 'g1')], ['g1'], { first: 3, last: 64 });

    expect(plan.update).toEqual([{ templateNo: 100, state: 'retiring', accessGroupId: null, resetApplied: false }]);
    expect(plan.create).toEqual([{ templateNo: 3, accessGroupId: 'g1' }]);
  });

  it('кончились номера — хвост списка групп остаётся без номера', () => {
    const plan = planTemplateAllocation([row(3, 'g1'), row(4, 'old', { state: 'retiring' })], ['g1', 'g2', 'g3', 'g4'], {
      first: 3,
      last: 5,
    });

    expect(plan.create).toEqual([{ templateNo: 5, accessGroupId: 'g2' }]);
    expect(plan.exhausted).toEqual(['g3', 'g4']);
  });

  it('номер вывода без записи освобождается раньше, чем считается нехватка', () => {
    const plan = planTemplateAllocation([row(3, 'old', { applied: false })], ['g1'], { first: 3, last: 3 });

    expect(plan.release).toEqual([3]);
    expect(plan.create).toEqual([{ templateNo: 3, accessGroupId: 'g1' }]);
    expect(plan.exhausted).toEqual([]);
  });
});
