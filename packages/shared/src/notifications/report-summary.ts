import { NOTIFICATION_MESSAGES } from '../messages/notifications';
import type { ReportResult, ReportRow, ReportTableSection } from '../reports/result';
import type { NotificationTextWithIcon } from './format';

const M = NOTIFICATION_MESSAGES.reportSummary;

/** Строк первого раздела в сводке — не больше. */
export const REPORT_SUMMARY_MAX_ROWS = 10;
/** Сводка целиком (заголовок и строки) — не длиннее: подпись к документу в Telegram — до 1024 знаков. */
export const REPORT_SUMMARY_MAX_LENGTH = 1000;

/**
 * Краткая сводка отчёта для рассылки по расписанию (шаг 166): заголовок,
 * подзаголовок (период, область, пометка об опоздании), показатели и до 10
 * первых строк первого табличного раздела — или «Нет данных». Не длиннее
 * 1000 знаков: лишние строки отбрасываются с «и ещё N». Простой текст:
 * разметку добавляет транспорт.
 */
export function summarizeReport(result: ReportResult): NotificationTextWithIcon {
  const head = [...result.subtitle, ...result.kpis.map((kpi) => M.kpi(kpi.label, kpi.value))];
  const table = result.sections.find((section): section is ReportTableSection => section.kind === 'table');
  const rows = table ? table.rows.map((row) => rowText(table, row)).filter((text) => text.length > 0) : [];

  if (rows.length === 0) return fit(result.title, [...head, M.noData]);

  const shown = rows.slice(0, REPORT_SUMMARY_MAX_ROWS).map(M.row);
  // Сначала — сколько строк влезает целиком вместе с «и ещё N».
  for (let count = shown.length; count >= 0; count -= 1) {
    const rest = rows.length - count;
    const lines = [...head, ...shown.slice(0, count), ...(rest > 0 ? [M.more(rest)] : [])];
    if (length(result.title, lines) <= REPORT_SUMMARY_MAX_LENGTH) return { icon: M.icon, title: result.title, lines };
  }
  return fit(result.title, [...head, M.more(rows.length)]);
}

/** Строка таблицы одной строкой: заголовок группы или ячейки по порядку колонок через « · ». */
function rowText(table: ReportTableSection, row: ReportRow): string {
  if (row.kind === 'group') return row.title ?? '';
  return table.columns
    .map((column) => row.cells[column.key]?.text ?? '')
    .filter((text) => text.length > 0)
    .join(' · ');
}

function length(title: string, lines: readonly string[]): number {
  return [title, ...lines].join('\n').length;
}

/** Обрезка по пределу — для подзаголовка и показателей, которые сами не влезли (длинная область). */
function fit(title: string, lines: readonly string[]): NotificationTextWithIcon {
  const kept: string[] = [];
  for (const line of lines) {
    if (length(title, [...kept, line]) > REPORT_SUMMARY_MAX_LENGTH) {
      const room = REPORT_SUMMARY_MAX_LENGTH - length(title, kept) - 2;
      if (room > 0) kept.push(`${line.slice(0, room)}…`);
      break;
    }
    kept.push(line);
  }
  return { icon: M.icon, title: title.slice(0, REPORT_SUMMARY_MAX_LENGTH), lines: kept };
}
