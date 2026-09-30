import { describe, expect, it } from 'bun:test';
import { buildPlanTemplate, buildWeekPlan, formatSegmentTime, mergeDayIntervals } from './week-plan';

const h = (hours: number, minutes = 0) => hours * 60 + minutes;

/** Enabled segments of a day as `begin-end`. */
function day(plan: ReturnType<typeof buildWeekPlan>, week: string): string[] {
  return plan.UserRightWeekPlanCfg.WeekPlanCfg.filter((slot) => slot.week === week && slot.enable).map(
    (slot) => `${slot.TimeSegment.beginTime}-${slot.TimeSegment.endTime}`,
  );
}

describe('mergeDayIntervals', () => {
  it('соприкасающиеся интервалы склеиваются: 08–12 и 12–18 → 08–18', () => {
    expect(
      mergeDayIntervals([
        { weekday: 1, startMinute: h(12), endMinute: h(18) },
        { weekday: 1, startMinute: h(8), endMinute: h(12) },
      ]),
    ).toEqual([{ startMinute: h(8), endMinute: h(18) }]);
  });

  it('цепочка склеек и разрыв между ними', () => {
    expect(
      mergeDayIntervals([
        { weekday: 1, startMinute: h(8), endMinute: h(9) },
        { weekday: 1, startMinute: h(9), endMinute: h(10) },
        { weekday: 1, startMinute: h(10), endMinute: h(11) },
        { weekday: 1, startMinute: h(13), endMinute: h(14) },
      ]),
    ).toEqual([
      { startMinute: h(8), endMinute: h(11) },
      { startMinute: h(13), endMinute: h(14) },
    ]);
  });

  it('пересекающиеся (форма не пропускает, терминал отвергает) — объединяются, не теряя доступа', () => {
    expect(
      mergeDayIntervals([
        { weekday: 1, startMinute: h(8), endMinute: h(12) },
        { weekday: 1, startMinute: h(9), endMinute: h(10) },
        { weekday: 1, startMinute: h(11), endMinute: h(14) },
      ]),
    ).toEqual([{ startMinute: h(8), endMinute: h(14) }]);
  });

  it('интервал с концом раньше начала или вне суток — ошибка программы', () => {
    expect(() => mergeDayIntervals([{ weekday: 1, startMinute: h(10), endMinute: h(10) }])).toThrow(RangeError);
    expect(() => mergeDayIntervals([{ weekday: 1, startMinute: 0, endMinute: 1441 }])).toThrow(RangeError);
    expect(() => mergeDayIntervals([{ weekday: 8, startMinute: 0, endMinute: 60 }])).toThrow(RangeError);
  });
});

describe('formatSegmentTime', () => {
  it('минуты → ЧЧ:ММ:СС; 1440 — 24:00:00, конец суток (В7)', () => {
    expect(formatSegmentTime(0)).toBe('00:00:00');
    expect(formatSegmentTime(h(9, 5))).toBe('09:05:00');
    expect(formatSegmentTime(1439)).toBe('23:59:00');
    expect(formatSegmentTime(1440)).toBe('24:00:00');
  });
});

describe('buildWeekPlan', () => {
  it('всегда все 56 слотов: PUT заменяет план целиком (В7)', () => {
    const plan = buildWeekPlan([{ weekday: 5, startMinute: h(10), endMinute: h(11) }]);
    const slots = plan.UserRightWeekPlanCfg.WeekPlanCfg;
    expect(slots).toHaveLength(56);
    expect(plan.UserRightWeekPlanCfg.enable).toBe(true);
    for (const week of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      expect(slots.filter((slot) => slot.week === week).map((slot) => slot.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    }
    expect(day(plan, 'Friday')).toEqual(['10:00:00-11:00:00']);
    expect(day(plan, 'Monday')).toEqual([]);
  });

  it('дни недели ISO: 1 — понедельник, 7 — воскресенье', () => {
    const plan = buildWeekPlan([
      { weekday: 1, startMinute: h(1), endMinute: h(2) },
      { weekday: 7, startMinute: h(3), endMinute: h(4) },
    ]);
    expect(day(plan, 'Monday')).toEqual(['01:00:00-02:00:00']);
    expect(day(plan, 'Sunday')).toEqual(['03:00:00-04:00:00']);
  });

  it('круглые сутки — 00:00:00–24:00:00; сутки из двух половин склеиваются в одни', () => {
    const plan = buildWeekPlan([
      { weekday: 3, startMinute: 0, endMinute: 1440 },
      { weekday: 4, startMinute: h(12), endMinute: 1440 },
      { weekday: 4, startMinute: 0, endMinute: h(12) },
    ]);
    expect(day(plan, 'Wednesday')).toEqual(['00:00:00-24:00:00']);
    expect(day(plan, 'Thursday')).toEqual(['00:00:00-24:00:00']);
  });

  it('пустое расписание — ни одного включённого слота: нет доступа, а не «всегда»', () => {
    const plan = buildWeekPlan([]);
    expect(plan.UserRightWeekPlanCfg.WeekPlanCfg).toHaveLength(56);
    expect(plan.UserRightWeekPlanCfg.WeekPlanCfg.every((slot) => !slot.enable)).toBe(true);
  });

  it('неиспользованный слот — как его возвращает терминал', () => {
    const slot = buildWeekPlan([]).UserRightWeekPlanCfg.WeekPlanCfg[0];
    expect(slot).toEqual({ week: 'Monday', id: 1, enable: false, TimeSegment: { beginTime: '00:00:00', endTime: '00:00:00' } });
  });

  it('8 интервалов в день — предел; после склейки их не больше', () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ weekday: 2, startMinute: h(i * 2), endMinute: h(i * 2 + 1) }));
    expect(day(buildWeekPlan(eight), 'Tuesday')).toHaveLength(8);

    const nine = [...eight, { weekday: 2, startMinute: h(20), endMinute: h(21) }];
    expect(() => buildWeekPlan(nine)).toThrow(RangeError);

    // Девять кусков, склеенных в один, — одна ячейка.
    const touching = Array.from({ length: 9 }, (_, i) => ({ weekday: 2, startMinute: h(i), endMinute: h(i + 1) }));
    expect(day(buildWeekPlan(touching), 'Tuesday')).toEqual(['00:00:00-09:00:00']);
  });

  it('порядок интервалов на входе не влияет на результат', () => {
    const a = [
      { weekday: 1, startMinute: h(13), endMinute: h(17) },
      { weekday: 1, startMinute: h(8), endMinute: h(12) },
      { weekday: 6, startMinute: h(9), endMinute: h(10) },
    ];
    expect(buildWeekPlan(a)).toEqual(buildWeekPlan([...a].reverse()));
  });
});

describe('buildPlanTemplate', () => {
  it('шаблон N ссылается на недельный план N, без праздников, имя наше и фиксированное', () => {
    expect(buildPlanTemplate(7)).toEqual({
      UserRightPlanTemplate: { enable: true, templateName: 'reflex-7', weekPlanNo: 7, holidayGroupNo: '' },
    });
  });

  it('имя укладывается в 32 байта (В7) при любом номере терминала', () => {
    expect(new TextEncoder().encode(buildPlanTemplate(1024).UserRightPlanTemplate.templateName).length).toBeLessThanOrEqual(32);
  });

  it('номер — положительное целое', () => {
    expect(() => buildPlanTemplate(0)).toThrow(RangeError);
  });
});
