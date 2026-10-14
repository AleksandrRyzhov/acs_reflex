/**
 * Тексты отчётов (этап 4, ADR-0029). Сервер собирает `ReportResult` только
 * из этого словаря — в `modules/reports` русских строк нет: один и тот же
 * текст уходит на экран, в PDF и в Telegram.
 */

import type { ReportGroup, ReportType } from '../reports/catalog';
import { dateOnlyToDots } from '../time/zoned';

/** «Снаружи» — не зона, а `NULL` (ADR-0025, п. 1). */
const OUTSIDE = 'Снаружи';

/** Сколько имён области перечислять в подзаголовке; остальные — «и ещё N». */
const SCOPE_NAMES_SHOWN = 5;

/** Число для показа: «10 000» с неразрывным пробелом. */
export function formatReportCount(count: number): string {
  return count.toLocaleString('ru-RU');
}

/** Склоняет слово «проход» по числу: 1 проход, 2 прохода, 5 проходов. */
export function pluralizePassages(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'проходов';
  if (last === 1) return 'проход';
  if (last >= 2 && last <= 4) return 'прохода';
  return 'проходов';
}

/** «12 проходов». */
function passagesCount(count: number): string {
  return `${formatReportCount(count)} ${pluralizePassages(count)}`;
}

function scopeNames(names: readonly string[]): string {
  if (names.length <= SCOPE_NAMES_SHOWN) return names.join(', ');
  return `${names.slice(0, SCOPE_NAMES_SHOWN).join(', ')} и ещё ${names.length - SCOPE_NAMES_SHOWN}`;
}

export const REPORT_MESSAGES = {
  /** Разделы каталога на экране. */
  groups: {
    presence: 'Присутствие и проходы',
    workTime: 'Рабочее время',
    security: 'Безопасность',
  } satisfies Record<ReportGroup, string>,

  types: {
    passages: {
      title: 'Проходы за период',
      description: 'Каждый состоявшийся проход сотрудника: когда, через какую дверь и в какую зону',
    },
    presence: {
      title: 'Кто на объекте',
      description: 'Кто сейчас внутри и в какой зоне — по последнему проходу сотрудника',
    },
    evacuation: {
      title: 'Эвакуационный список',
      description: 'Все, кто сейчас внутри, по зонам — с колонкой для отметки при проверке',
    },
  } satisfies Record<ReportType, { title: string; description: string }>,

  /** Значения нет. */
  empty: '—',

  /** Первая строка подзаголовка. */
  periodLine: (from: string, to: string): string =>
    from === to ? `За ${dateOnlyToDots(from)}` : `Период: ${dateOnlyToDots(from)} — ${dateOnlyToDots(to)}`,

  /** Период в записи журнала о выгрузке (шаг 143): «01.10.2026 — 13.10.2026»; без периода — «—». */
  periodShort: (period: { readonly from: string; readonly to: string } | null): string =>
    period === null
      ? '—'
      : period.from === period.to
        ? dateOnlyToDots(period.from)
        : `${dateOnlyToDots(period.from)} — ${dateOnlyToDots(period.to)}`,

  /** Строки области в подзаголовке — только для заданных фильтров. */
  scope: {
    departments: (names: readonly string[], includeNested: boolean): string =>
      `Подразделения: ${scopeNames(names)}${includeNested ? ' и вложенные' : ''}`,
    personas: (names: readonly string[]): string => `Сотрудники: ${scopeNames(names)}`,
    territories: (names: readonly string[]): string => `Зоны: ${scopeNames(names)}`,
    devices: (names: readonly string[]): string => `Двери: ${scopeNames(names)}`,
  },

  /** ФИО сотрудника в корзине — история за ним остаётся. */
  deletedPersona: (fio: string): string => `${fio} (удалён)`,
  /** Скрытая зона: строки журнала ссылаются на неё навсегда (ADR-0025, п. 3). */
  hiddenTerritory: (name: string): string => `${name} (скрыта)`,
  /** «Снаружи → Офис»; `null` — снаружи. */
  movement: (from: string | null, to: string | null): string => `${from ?? OUTSIDE} → ${to ?? OUTSIDE}`,

  /** «12 проходов». */
  passagesCount,

  /** PDF отчёта (шаг 142, ADR-0030). */
  pdf: {
    author: 'СКУД «Рефлекс»',
    producer: 'СКУД «Рефлекс» (pdf-lib)',
    /** Пустой отчёт — одна страница с шапкой и этой строкой. */
    noData: 'Нет данных за выбранный период',
    /** Заголовок раздела на следующей странице; у раздела без названия — название отчёта. */
    continued: (title: string): string => `${title} (продолжение)`,
    /** Подвал слева: «СКУД «Рефлекс» · сформирован 13.10.2026 14:05 · Иванов И. И.». */
    footer: (generatedAt: string, operatorName: string): string =>
      `СКУД «Рефлекс» · сформирован ${generatedAt} · ${operatorName}`,
    /** Подвал справа. */
    page: (page: number, pageCount: number): string => `Стр. ${page} из ${pageCount}`,
    /** Строка номера документа в подвале (шаг 143); без номера место остаётся пустым. */
    documentNumber: (documentNumber: string): string => `Документ № ${documentNumber}`,
    /** Подпись под QR-кодом на первой странице (шаг 143). */
    qrCaption: 'Проверка подлинности',
    /** «Проходы за период 01.10.2026-13.10.2026.pdf»; без периода — только название. */
    fileName: (title: string, period: { readonly from: string; readonly to: string } | null): string =>
      period === null
        ? `${title}.pdf`
        : period.from === period.to
          ? `${title} ${dateOnlyToDots(period.from)}.pdf`
          : `${title} ${dateOnlyToDots(period.from)}-${dateOnlyToDots(period.to)}.pdf`,
  },

  passages: {
    columns: {
      occurredAt: 'Дата и время',
      persona: 'Сотрудник',
      department: 'Подразделение',
      device: 'Дверь',
      movement: 'Направление',
      outcome: 'Итог',
    },
    /** Итог датчика двери `confirmed` (ADR-0024). */
    outcomeConfirmed: 'Прошёл, дверь открыта',
    kpis: {
      passages: 'Проходов',
      personas: 'Сотрудников',
      devices: 'Дверей',
    },
    noDirectionNote: 'У части проходов направление не записано (дверь не была размещена)',
    truncatedNote: (limit: number): string =>
      `Показаны первые ${passagesCount(limit)} — сузьте период или область`,
  },

  /** «Кто на объекте» (шаг 145). */
  presence: {
    /** Подзаголовок вместо периода: «На 13.10.2026 14:05». */
    asOfLine: (date: string, time: string): string => `На ${date} ${time}`,
    /** Строка-группа раздела: «Офис — 42 чел.». */
    zoneGroup: (zone: string, count: number): string => `${zone} — ${formatReportCount(count)} чел.`,
    columns: {
      persona: 'Сотрудник',
      department: 'Подразделение',
      since: 'С какого времени',
      device: 'Дверь',
    },
    overDayHint: 'на объекте дольше суток',
    kpis: {
      inside: 'Всего внутри',
      zones: 'Зон',
      overDay: 'Дольше суток',
    },
    /** Двери, где выход только кнопкой (ADR-0025): кнопка человека не знает. */
    exitButtonNote: (doors: readonly string[]): string =>
      `Выход только по кнопке: ${scopeNames(doors)}. Вышедшие через эти двери числятся внутри`,
    truncatedNote: (limit: number): string => `Показаны первые ${formatReportCount(limit)} чел. — сузьте область`,
  },

  /** «Эвакуационный список» (шаг 145). */
  evacuation: {
    columns: {
      number: '№',
      persona: 'Сотрудник',
      department: 'Подразделение',
      since: 'С',
      mark: 'Отметка',
    },
    /** «Сформирован 13.10.2026 в 14:05 — проходы после этого времени не учтены». */
    generatedLine: (date: string, time: string): string =>
      `Сформирован ${date} в ${time} — проходы после этого времени не учтены`,
  },
} as const;
