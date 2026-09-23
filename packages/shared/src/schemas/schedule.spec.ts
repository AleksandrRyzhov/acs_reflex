import { describe, expect, it } from 'bun:test';
import { saveScheduleSchema } from './schedule';
import { setupZodLocale } from './setup';

setupZodLocale();

function baseInput(intervals: Array<{ weekday: number; startMinute: number; endMinute: number }>) {
  return { name: 'Смена', description: null, intervals };
}

describe('saveScheduleSchema', () => {
  it('принимает расписание без пересечений', () => {
    const result = saveScheduleSchema.safeParse(
      baseInput([{ weekday: 1, startMinute: 480, endMinute: 720 }]),
    );
    expect(result.success).toBe(true);
  });

  it('пересечение интервалов даёт ошибку на startMinute второго интервала', () => {
    const result = saveScheduleSchema.safeParse(
      baseInput([
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 600, endMinute: 840 },
      ]),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join('.') === 'intervals.1.startMinute');
      expect(issue).toBeDefined();
      expect(issue?.message).toContain('08:00');
      expect(issue?.message).toContain('12:00');
    }
  });

  it('девятый интервал в день даёт ошибку dayLimit', () => {
    const intervals = Array.from({ length: 9 }, (_, i) => ({
      weekday: 1,
      startMinute: i * 60,
      endMinute: i * 60 + 30,
    }));
    const result = saveScheduleSchema.safeParse(baseInput(intervals));

    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join('.') === 'intervals.8.startMinute');
      expect(issue?.message).toContain('8 интервалов');
    }
  });

  it('касание интервалов не считается пересечением', () => {
    const result = saveScheduleSchema.safeParse(
      baseInput([
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 720, endMinute: 1020 },
      ]),
    );
    expect(result.success).toBe(true);
  });
});
