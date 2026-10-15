import { describe, expect, it } from 'bun:test';
import type { ReportResult, ReportRow } from '../reports/result';
import { REPORT_SUMMARY_MAX_LENGTH, summarizeReport } from './report-summary';

function result(rows: readonly ReportRow[], overrides: Partial<ReportResult> = {}): ReportResult {
  return {
    reportType: 'notArrived',
    title: 'Не пришли сегодня',
    subtitle: ['За 15.10.2026'],
    period: { from: '2026-10-15', to: '2026-10-15' },
    generatedAt: '2026-10-15T06:30:00.000Z',
    orientation: 'portrait',
    kpis: [{ label: 'Не пришли', value: String(rows.length) }],
    sections: [
      {
        kind: 'table',
        id: 'main',
        columns: [
          { key: 'fio', title: 'Сотрудник', kind: 'text', weight: 2 },
          { key: 'department', title: 'Подразделение', kind: 'text', weight: 1 },
        ],
        rows,
      },
    ],
    notes: [],
    truncated: false,
    rowCount: rows.length,
    ...overrides,
  };
}

const row = (fio: string, department = 'Склад'): ReportRow => ({
  kind: 'data',
  cells: { fio: { text: fio }, department: { text: department } },
});

describe('summarizeReport', () => {
  it('заголовок, период, показатели и строки первого раздела', () => {
    const summary = summarizeReport(result([row('Иванов Иван'), row('Петрова Мария', 'Офис')]));
    expect(summary.icon).toBe('📊');
    expect(summary.title).toBe('Не пришли сегодня');
    expect(summary.lines).toEqual(['За 15.10.2026', 'Не пришли: 2', '• Иванов Иван · Склад', '• Петрова Мария · Офис']);
  });

  it('пустой раздел — «Нет данных»', () => {
    expect(summarizeReport(result([])).lines).toEqual(['За 15.10.2026', 'Не пришли: 0', 'Нет данных']);
  });

  it('не больше 10 строк и «и ещё N»', () => {
    const rows = Array.from({ length: 14 }, (_, index) => row(`Сотрудник ${index + 1}`));
    const lines = summarizeReport(result(rows)).lines;
    expect(lines.filter((line) => line.startsWith('• '))).toHaveLength(10);
    expect(lines.at(-1)).toBe('и ещё 4');
  });

  it('не длиннее 1000 знаков', () => {
    const rows = Array.from({ length: 10 }, (_, index) => row(`${'Очень длинное имя '.repeat(8)}${index}`));
    const summary = summarizeReport(result(rows, { subtitle: ['За 15.10.2026', `Подразделения: ${'Цех, '.repeat(200)}`] }));
    expect([summary.title, ...summary.lines].join('\n').length).toBeLessThanOrEqual(REPORT_SUMMARY_MAX_LENGTH);
  });
});
