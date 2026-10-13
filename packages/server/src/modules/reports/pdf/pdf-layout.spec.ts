import { describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES, type ReportResult, type ReportRow, type ReportTableSection } from '@reflex/shared';
import {
  MIN_COLUMN_WIDTH,
  columnWidths,
  layoutReport,
  pageGeometry,
  wrapText,
  type MeasureText,
  type RowItem,
  type TextItem,
} from './pdf-layout';

/** Ширина текста в тестах — «длина × 5», без шрифта. */
const measure: MeasureText = (text) => text.length * 5;

function report(rows: readonly ReportRow[], extra: Partial<ReportResult> = {}): ReportResult {
  const section: ReportTableSection = {
    kind: 'table',
    id: 'main',
    columns: [
      { key: 'a', title: 'Колонка А', kind: 'text', weight: 1 },
      { key: 'b', title: 'Колонка Б', kind: 'number', weight: 1 },
    ],
    rows,
  };
  return {
    reportType: 'passages',
    title: 'Проходы за период',
    subtitle: ['Период: 01.10.2026 — 13.10.2026'],
    period: { from: '2026-10-01', to: '2026-10-13' },
    generatedAt: '2026-10-13T11:05:00.000Z',
    orientation: 'portrait',
    kpis: [{ label: 'Проходов', value: '1 000' }],
    sections: [section],
    notes: [],
    truncated: false,
    rowCount: rows.length,
    ...extra,
  };
}

const data = (index: number): ReportRow => ({
  kind: 'data',
  cells: { a: { text: `Строка ${index}` }, b: { text: String(index) } },
});

const rowsOf = (page: { items: readonly unknown[] }) =>
  page.items.filter((item): item is RowItem => (item as RowItem).kind === 'row');

describe('Раскладка PDF — перенос текста', () => {
  it('переносит по словам в ширину колонки', () => {
    // «один два три» — 12 символов = 60 pt; в 40 pt влезает «один два» (8 × 5 = 40).
    expect(wrapText('один два три', 40, 9, false, measure)).toEqual(['один два', 'три']);
  });

  it('режет по символам слово длиннее колонки', () => {
    expect(wrapText('абвгдеёжзий', 25, 9, false, measure)).toEqual(['абвгд', 'еёжзи', 'й']);
  });

  it('четвёртая строка не выводится — третья кончается «…»', () => {
    const lines = wrapText('раз два три четыре', 30, 9, false, measure);
    expect(lines).toHaveLength(3);
    expect(lines.slice(0, 2)).toEqual(['раз', 'два']);
    expect(lines[2]!.endsWith('…')).toBe(true);
    expect(measure(lines[2]!, 9, false)).toBeLessThanOrEqual(30);
  });

  it('пустой текст — одна пустая строка', () => {
    expect(wrapText('', 40, 9, false, measure)).toEqual(['']);
  });
});

describe('Раскладка PDF — ширины колонок', () => {
  it('делит ширину пропорционально весам', () => {
    expect(columnWidths([1, 2, 1], 400)).toEqual([100, 200, 100]);
  });

  it('узкая колонка поднимается до минимума, остаток — остальным по весам', () => {
    const widths = columnWidths([1, 50, 50], 404);
    expect(widths[0]).toBe(MIN_COLUMN_WIDTH);
    expect(widths[1]).toBeCloseTo((404 - MIN_COLUMN_WIDTH) / 2);
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeCloseTo(404);
  });
});

describe('Раскладка PDF — страницы', () => {
  it('строка group не остаётся последней на странице', () => {
    // Подбираем, где группа упала бы последней: перебираем число строк перед ней.
    for (let before = 30; before < 60; before++) {
      const rows: ReportRow[] = [
        ...Array.from({ length: before }, (_, index) => data(index)),
        { kind: 'group', title: 'Склад', cells: {} },
        data(before),
      ];
      const layout = layoutReport(report(rows), measure);
      for (const page of layout.pages) {
        const pageRows = rowsOf(page);
        expect(pageRows[pageRows.length - 1]!.rowKind).not.toBe('group');
      }
    }
  });

  it('заголовок таблицы повторяется на каждой странице, раздел — с «(продолжение)»', () => {
    const layout = layoutReport(report(Array.from({ length: 200 }, (_, index) => data(index))), measure);
    expect(layout.pages.length).toBeGreaterThan(1);
    for (const [index, page] of layout.pages.entries()) {
      expect(rowsOf(page)[0]!.rowKind).toBe('header');
      const texts = page.items.filter((item): item is TextItem => item.kind === 'text').map((item) => item.text);
      if (index > 0) expect(texts).toContain(REPORT_MESSAGES.pdf.continued('Проходы за период'));
    }
  });

  it('1000 строк — ожидаемое число страниц, каждая строка ровно один раз и по порядку', () => {
    const layout = layoutReport(report(Array.from({ length: 1000 }, (_, index) => data(index))), measure);
    // Строка — 9 × 1,25 + 2 × 3 = 17,25 pt; тело страницы — от 36 до 842 − 36 − 26 = 780 pt.
    // Первая: шапка до 170 pt + заголовок таблицы → (780 − 187,25) / 17,25 = 34 строки;
    // остальные: «(продолжение)» 17,75 + заголовок 17,25 → (780 − 71) / 17,25 = 41.
    // 34 + 23 × 41 = 977 < 1000 ≤ 34 + 24 × 41 → 25 страниц.
    expect(layout.pages).toHaveLength(25);
    const indexes = layout.pages.flatMap((page) =>
      rowsOf(page).flatMap((row) => (row.rowKind === 'data' ? [row.rowIndex] : [])),
    );
    expect(indexes).toEqual(Array.from({ length: 1000 }, (_, index) => index));
    const geometry = pageGeometry('portrait');
    for (const page of layout.pages) {
      for (const row of rowsOf(page)) expect(row.y + row.height).toBeLessThanOrEqual(geometry.bodyBottom);
    }
  });

  it('пустой отчёт — одна страница со строкой «Нет данных за выбранный период»', () => {
    const layout = layoutReport(report([]), measure);
    expect(layout.pages).toHaveLength(1);
    const texts = layout.pages[0]!.items.filter((item): item is TextItem => item.kind === 'text').map((item) => item.text);
    expect(texts).toContain(REPORT_MESSAGES.pdf.noData);
    expect(rowsOf(layout.pages[0]!)).toHaveLength(0);
  });
});
