import type { ReportChartSection } from './result';

/**
 * Правила графика отчёта (шаг 156) — общие для экрана (`ReportChart`) и PDF:
 * одни и те же деления оси Y и шаг подписей оси X, поэтому график на экране и
 * в документе читается одинаково.
 */

export interface ChartScale {
  /** Верх оси Y — последнее деление. */
  readonly max: number;
  /** Деления оси Y снизу вверх, от 0 до `max`: 3–5 значений. */
  readonly ticks: readonly number[];
}

/** Деления процентов — четверти: 0, 25, 50, 75, 100. */
const PERCENT_TICKS = [0, 25, 50, 75, 100] as const;
/** Сколько промежутков между делениями хотим; получится от 2 до 4. */
const TARGET_INTERVALS = 4;
const NICE_STEPS = [1, 2, 5, 10] as const;

/**
 * Ось Y: проценты — 0…100 четвертями (выше 100 — тем же шагом дальше);
 * люди и часы — «круглый» шаг 1, 2, 5 × 10ⁿ, целый. Все нули — ось всё равно
 * есть (0…2), а не деление на ноль. Линия нормы попадает в шкалу.
 */
export function chartScale(section: Pick<ReportChartSection, 'unit' | 'bars' | 'target'>): ChartScale {
  const top = Math.max(0, section.target ?? 0, ...section.bars.map((bar) => bar.value));

  if (section.unit === '%') {
    if (top <= 100) return { max: 100, ticks: PERCENT_TICKS };
    const step = niceStep(top / TARGET_INTERVALS);
    return withStep(step, Math.max(2, Math.ceil(top / step)));
  }

  const step = Math.max(1, niceStep(Math.max(top, 1) / TARGET_INTERVALS));
  return withStep(step, Math.max(2, Math.ceil(top / step)));
}

/**
 * Подписывать каждую N-ю метку оси X, чтобы соседние не наезжали: `slot` —
 * ширина места на столбец, `labelWidth` — ширина самой длинной подписи
 * (с зазором), в тех же единицах. Первая метка подписывается всегда.
 */
export function chartLabelEvery(barCount: number, slot: number, labelWidth: number): number {
  if (barCount <= 1 || slot <= 0) return 1;
  return Math.max(1, Math.ceil(labelWidth / slot));
}

function niceStep(raw: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return NICE_STEPS.find((step) => step * magnitude >= raw)! * magnitude;
}

function withStep(step: number, intervals: number): ChartScale {
  return { max: step * intervals, ticks: Array.from({ length: intervals + 1 }, (_, index) => step * index) };
}
