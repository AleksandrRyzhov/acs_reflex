import type { ReportType } from './catalog';

/*
 * Результат отчёта (ADR-0029, п. 1) — содержимое, а не вёрстка. Из одного
 * результата строятся три вида: экран (`ReportView`), PDF и Telegram, поэтому
 * текст каждой ячейки готовит сервер.
 */

export type ReportTone = 'default' | 'success' | 'warning' | 'danger' | 'muted';
export type ReportValueKind = 'text' | 'number' | 'duration' | 'time' | 'date' | 'datetime' | 'status';

export interface ReportColumn {
  readonly key: string;
  readonly title: string;
  readonly kind: ReportValueKind;
  readonly align?: 'left' | 'right' | 'center';
  /** Относительная ширина: колонка 2 вдвое шире колонки 1 (и на экране, и в PDF). */
  readonly weight: number;
  /** Тон заголовка: выходные и праздники в сетке табеля — серые (шаг 154). На экране и в PDF — фон ячейки. */
  readonly headerTone?: ReportTone;
}

/** Раздел шире стольких колонок — компактный: мелкий шрифт, первая колонка прилипает (экран), 7 pt (PDF). */
export const REPORT_COMPACT_COLUMNS = 15;

/** Ссылка из ячейки — клиент строит переход; PDF и Telegram её не показывают. */
export type ReportLink =
  | { readonly kind: 'persona'; readonly personaId: string }
  | {
      readonly kind: 'journal';
      readonly personaId?: string;
      readonly deviceId?: string;
      readonly from: string;
      readonly to: string;
    };

export interface ReportCell {
  /** Готовый текст — одинаковый на экране, в PDF и в Telegram. Сервер форматирует сам. */
  readonly text: string;
  /** Сырое значение для сортировки и выравнивания: минуты, число, ISO-время. */
  readonly sort?: string | number | null;
  readonly tone?: ReportTone;
  /** Подсказка при наведении (экран) — например, «первый вход 09:07». */
  readonly hint?: string;
  readonly link?: ReportLink;
}

export interface ReportRow {
  readonly kind: 'data' | 'group' | 'total';
  /** У `group` — заголовок группы во всю ширину (например, подразделение). */
  readonly title?: string;
  readonly cells: Readonly<Record<string, ReportCell>>;
}

export interface ReportTableSection {
  readonly kind: 'table';
  readonly id: string;
  readonly title?: string;
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly ReportRow[];
}

/** Единица значений графика: проценты, люди, часы. */
export type ReportChartUnit = '%' | 'people' | 'hours';

export interface ReportChartBar {
  /** Подпись оси X — короткая («01.10»). */
  readonly label: string;
  readonly value: number;
  readonly tone?: ReportTone;
  /** Подсказка при наведении (экран); без неё — «01.10: 92 %». */
  readonly hint?: string;
}

/**
 * Столбчатый график (шаг 156, ADR-0029, «Последствия»): экран рисует его
 * своим SVG, PDF — прямоугольниками; деления оси — `chartScale` (`reports/chart.ts`),
 * одни и те же в обоих видах.
 */
export interface ReportChartSection {
  readonly kind: 'chart';
  readonly id: string;
  readonly title: string;
  readonly unit: ReportChartUnit;
  /** По порядку оси X. */
  readonly bars: readonly ReportChartBar[];
  /** Горизонтальная линия нормы, например 90 %. */
  readonly target?: number;
}

export type ReportSection = ReportTableSection | ReportChartSection;

/** Пустой раздел: таблица без строк или график без столбцов. */
export function isReportSectionEmpty(section: ReportSection): boolean {
  return section.kind === 'chart' ? section.bars.length === 0 : section.rows.length === 0;
}

export interface ReportKpi {
  readonly label: string;
  readonly value: string;
  readonly tone?: ReportTone;
}

export interface ReportNote {
  readonly tone: 'info' | 'warning';
  readonly text: string;
  /**
   * Машинно-читаемый вид примечания: по `archiveNotIncluded` экран ставит рядом
   * кнопку «Показать с архивом» (шаг 239). PDF поле не читает.
   */
  readonly kind?: 'archiveNotIncluded';
}

export interface ReportResult {
  readonly reportType: ReportType;
  readonly title: string;
  /** Строки под заголовком: период, область («Подразделение: Склад и вложенные»). */
  readonly subtitle: readonly string[];
  /** ГГГГ-ММ-ДД, включительно. */
  readonly period: { readonly from: string; readonly to: string } | null;
  /** ISO. */
  readonly generatedAt: string;
  readonly orientation: 'portrait' | 'landscape';
  readonly kpis: readonly ReportKpi[];
  readonly sections: readonly ReportSection[];
  readonly notes: readonly ReportNote[];
  /** Данных больше лимита экрана — показана часть, в примечаниях сказано, как сузить. */
  readonly truncated: boolean;
  readonly rowCount: number;
}
