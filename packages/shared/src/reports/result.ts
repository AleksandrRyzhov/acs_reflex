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

/** Объединение из одного вида намеренно: следующие виды (график — шаг 156) добавляются сюда. */
export type ReportSection = ReportTableSection;

export interface ReportKpi {
  readonly label: string;
  readonly value: string;
  readonly tone?: ReportTone;
}

export interface ReportNote {
  readonly tone: 'info' | 'warning';
  readonly text: string;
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
