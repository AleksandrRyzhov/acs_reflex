import { REPORT_CATALOG, REPORT_MESSAGES, UI_MESSAGES, type ReportPreset } from '@reflex/shared';
import { formatDateOnly } from '../../lib/format';

const T = UI_MESSAGES.reports.presets;

/** Параметры набора без типа: «Вчера · Склад, Охрана + 2»; у отчёта без периода — только область. */
export function presetParamsSummary(preset: ReportPreset): string {
  const hasPeriod = (REPORT_CATALOG[preset.reportType].fields as readonly string[]).includes('period');
  const period =
    preset.period === 'custom' && preset.from && preset.to
      ? T.periodRange(formatDateOnly(preset.from), formatDateOnly(preset.to))
      : UI_MESSAGES.reports.periods[preset.period];
  const names = [...preset.departments, ...preset.personas, ...preset.territories, ...preset.devices].map(
    (item) => item.name,
  );
  return [...(hasPeriod ? [period] : []), names.length > 0 ? T.scopeSummary(names) : T.scopeAll].join(' · ');
}

/** «Проходы за период · Вчера · Склад, Охрана + 2» — «Мои отчёты» (шаг 147). */
export function presetSummary(preset: ReportPreset): string {
  return `${REPORT_MESSAGES.types[preset.reportType].title} · ${presetParamsSummary(preset)}`;
}
