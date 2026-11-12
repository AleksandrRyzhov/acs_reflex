import { describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES, type ReportResult, type ReportRow } from '@reflex/shared';
import { PDFDocument } from 'pdf-lib';
import { renderReportPdf } from './report-pdf-draw';

const ROWS = 5000;
const LIMIT_MS = 5000;
const LIMIT_MEMORY_MB = 150;

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} МБ`;

/** 5000 строк × 6 колонок — как «Проходы за период»: альбомная, тексты разной длины. */
function report(): ReportResult {
  const rows: ReportRow[] = Array.from({ length: ROWS }, (_, index) => ({
    kind: 'data',
    cells: {
      occurredAt: { text: `13.10.2026 ${String(8 + (index % 10)).padStart(2, '0')}:07:15` },
      persona: { text: `Константинопольская-Щукина Юлия Эдуардовна ${index}` },
      department: { text: index % 3 ? 'Отдел логистики и складского хранения' : 'Бухгалтерия' },
      device: { text: `Проходная, турникет ${index % 7}` },
      movement: { text: 'Снаружи → Административный корпус' },
      outcome: index % 4 ? { text: 'Прошёл, дверь открыта', tone: 'success' } : { text: '—' },
    },
  }));
  const column = (key: string, title: string, weight: number) => ({ key, title, kind: 'text' as const, weight });
  return {
    reportType: 'passages',
    title: REPORT_MESSAGES.types.passages.title,
    subtitle: [REPORT_MESSAGES.periodLine('2026-07-13', '2026-10-13')],
    period: { from: '2026-07-13', to: '2026-10-13' },
    generatedAt: new Date().toISOString(),
    orientation: 'landscape',
    kpis: [{ label: REPORT_MESSAGES.passages.kpis.passages, value: String(ROWS) }],
    sections: [
      {
        kind: 'table',
        id: 'passages',
        columns: [
          column('occurredAt', 'Дата и время', 2),
          column('persona', 'Сотрудник', 3),
          column('department', 'Подразделение', 3),
          column('device', 'Дверь', 2),
          column('movement', 'Направление', 3),
          column('outcome', 'Итог', 2),
        ],
        rows,
      },
    ],
    notes: [],
    truncated: false,
    rowCount: ROWS,
  };
}

/**
 * Шаг 142 [GATE], ADR-0030: PDF на ~120 страниц — меньше 5 с и прирост памяти
 * процесса меньше 150 МБ на dev-машине. Хуже — остановиться и обсудить, а не
 * подгонять. Файл идёт вне параллельного прогона (`test:load`).
 */
describe('PDF отчёта — 5000 строк × 6 колонок', () => {
  it('собирается быстрее 5 с, память растёт меньше чем на 150 МБ', async () => {
    // Рисование без пула: замер — сама сборка, как её выполняет фоновый поток (ADR-0050).
    const renderer = { render: renderReportPdf };
    const result = report();
    // Прогрев: чтение TTF и JIT — не часть замера одного документа.
    await renderer.render({ ...result, sections: [] }, { operatorName: 'Иванов И. И.' }, 'Europe/Moscow');
    Bun.gc(true);

    const before = process.memoryUsage().rss;
    let peak = before;
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 20);
    const started = performance.now();
    const { bytes, pageCount } = await renderer.render(result, { operatorName: 'Иванов И. И.' }, 'Europe/Moscow');
    const elapsed = performance.now() - started;
    clearInterval(sampler);
    peak = Math.max(peak, process.memoryUsage().rss);

    console.log(
      `PDF ${ROWS} строк: ${pageCount} стр., ${(bytes.byteLength / 1024).toFixed(0)} КБ, ${(elapsed / 1000).toFixed(2)} с; ` +
        `RSS до ${mb(before)}, пик ${mb(peak)}, прирост ${mb(peak - before)}`,
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(pageCount);
    expect(elapsed).toBeLessThan(LIMIT_MS);
    expect(peak - before).toBeLessThan(LIMIT_MEMORY_MB * 1024 * 1024);
  }, 60_000);
});
