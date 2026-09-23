/**
 * Проверка интервалов расписания — общая для клиента и сервера.
 *
 * Лимит в 8 интервалов на день взят не с потолка: это ограничение
 * терминалов Hikvision (`weekPlan` — 7 дней × 8 периодов). Проверка здесь
 * даёт оператору понятную подсказку у конкретного интервала; лимит в БД
 * (колонка `slot` + CHECK + unique) гарантирует его, даже если запрос
 * пришёл в обход схемы.
 */

export const MINUTES_PER_DAY = 1440;
/** Ограничение терминалов Hikvision: weekPlan — 7 дней × 8 периодов. */
export const MAX_INTERVALS_PER_DAY = 8;

const TIME_OF_DAY_PATTERN = /^(\d{1,2}):(\d{2})$/;

/** 'ЧЧ:ММ' → минуты от полуночи; '24:00' допустимо (конец суток). Всё прочее вне 00:00–24:00 → null. */
export function parseTimeOfDay(value: string): number | null {
  const match = TIME_OF_DAY_PATTERN.exec(value);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59) return null;

  const totalMinutes = hours * 60 + minutes;
  if (totalMinutes < 0 || totalMinutes > MINUTES_PER_DAY) return null;
  return totalMinutes;
}

/** Минуты от полуночи → 'ЧЧ:ММ'; 1440 → '24:00'. */
export function formatTimeOfDay(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export interface IntervalLike {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface IntervalIssue {
  /** Индекс в исходном (не отсортированном) массиве intervals. */
  index: number;
  field: 'startMinute' | 'endMinute';
  kind: 'overlap' | 'dayLimit';
  /** Для overlap — индекс интервала, с которым пересечение. */
  otherIndex?: number;
}

/**
 * Все нарушения правил недели: пересечения интервалов одного дня
 * и превышение лимита интервалов в день. Порядок исходного массива
 * не меняет — индексы в `IntervalIssue` ссылаются на него напрямую.
 */
export function findIntervalIssues(intervals: readonly IntervalLike[]): IntervalIssue[] {
  const issues: IntervalIssue[] = [];

  const byWeekday = new Map<number, number[]>();
  intervals.forEach((interval, index) => {
    const indices = byWeekday.get(interval.weekday) ?? [];
    indices.push(index);
    byWeekday.set(interval.weekday, indices);
  });

  for (const indices of byWeekday.values()) {
    // Сортируем индексы по времени начала — только для обнаружения
    // пересечений и подсчёта лимита; сами индексы остаются исходными.
    const sorted = [...indices].sort((a, b) => {
      const ia = intervals[a]!;
      const ib = intervals[b]!;
      if (ia.startMinute !== ib.startMinute) return ia.startMinute - ib.startMinute;
      return a - b;
    });

    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const aIndex = sorted[i]!;
        const bIndex = sorted[j]!;
        const a = intervals[aIndex]!;
        const b = intervals[bIndex]!;
        if (a.startMinute < b.endMinute && b.startMinute < a.endMinute) {
          // Ошибка — на том, что начинается позже; при равном начале — на том,
          // что стоит дальше в исходном массиве (sorted это уже учитывает).
          issues.push({ index: bIndex, field: 'startMinute', kind: 'overlap', otherIndex: aIndex });
        }
      }
    }

    if (sorted.length > MAX_INTERVALS_PER_DAY) {
      for (let i = MAX_INTERVALS_PER_DAY; i < sorted.length; i++) {
        issues.push({ index: sorted[i]!, field: 'startMinute', kind: 'dayLimit' });
      }
    }
  }

  return issues;
}
