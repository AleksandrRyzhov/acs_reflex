/**
 * Тексты отчётов (этап 4, ADR-0029). Сервер собирает `ReportResult` только
 * из этого словаря — в `modules/reports` русских строк нет: один и тот же
 * текст уходит на экран, в PDF и в Telegram.
 */

import type { ReportGroup, ReportType } from '../reports/catalog';
import type { ReportChartUnit } from '../reports/result';
import { dateOnlyToDots } from '../time/zoned';
import type { AbsenceKind } from '../work-time/absences';
import { WORK_TIME_MESSAGES } from './work-time';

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

/** Минуты → «8:10», «176:30» — часы табеля (шаг 154). */
export function formatHoursMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Минуты → «7 мин», «1 ч 05 мин», «2 ч» — на сколько опоздал (шаг 155). */
export function formatLateness(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${String(rest).padStart(2, '0')} мин`;
}

/** «у 1 сотрудника», «у 5 сотрудников» — родительный падеж по числу. */
function personasGenitive(count: number): string {
  const lastTwo = count % 100;
  return count % 10 === 1 && lastTwo !== 11 ? 'сотрудника' : 'сотрудников';
}

/** День недели даты табеля по дням: 0 = Пн (`isoWeekday`). */
const WEEKDAYS_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'] as const;

/** Отметка «приходил во время отсутствия» — по виду отсутствия. */
const DURING_ABSENCE = {
  vacation: 'в отпуске',
  sick: 'на больничном',
  businessTrip: 'в командировке',
  dayOff: 'в отгуле',
  other: 'во время отсутствия',
} as const satisfies Record<AbsenceKind, string>;

const ABSENCE_CODES = WORK_TIME_MESSAGES.absenceKinds;

/** Сколько дверей называть в строке отказов; остальные — «и ещё N». */
const DOORS_SHOWN = 3;

/** «92 %» — с неразрывным пробелом: число и знак не расходятся по строкам (и в PDF). */
export function formatPercent(value: number): string {
  return `${value} %`;
}

/** Подписи единиц графика (шаг 156). */
const CHART_UNITS = { '%': '%', people: 'чел.', hours: 'ч' } as const satisfies Record<ReportChartUnit, string>;

/** Значение графика с единицей: «92 %», «23 чел.», «8 ч». */
function chartValue(value: number, unit: ReportChartUnit): string {
  return unit === '%' ? formatPercent(value) : `${formatReportCount(value)} ${CHART_UNITS[unit]}`;
}

/** Подсказка дня посещаемости: «в отпуске 2» — кто отсутствовал и почему. */
const ABSENT_FOR = {
  vacation: 'в отпуске',
  sick: 'на больничном',
  businessTrip: 'в командировке',
  dayOff: 'в отгуле',
  other: 'отсутствуют',
} as const satisfies Record<AbsenceKind, string>;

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
    timesheet: {
      title: 'Табель',
      description: 'Месяц сеткой: по дням — отработанные часы, прогулы, отпуска и выходные; справа — итоги',
    },
    timesheetDays: {
      title: 'Табель по дням',
      description: 'Каждый день сотрудника: план, когда пришёл и ушёл, сколько отработал, опоздания и отметки',
    },
    lateness: {
      title: 'Опоздания и ранние уходы',
      description: 'Кто и насколько опаздывает и уходит раньше: итоги по сотрудникам и каждый случай по дням',
    },
    notArrived: {
      title: 'Не пришли сегодня',
      description: 'У кого смена уже началась, а прохода ещё нет — и на сколько они опаздывают',
    },
    violations: {
      title: 'Нарушения',
      description: 'Отказы в доступе, тревоги дверей, работа в выходные, дни без выхода и кто на объекте дольше суток',
    },
    departmentAttendance: {
      title: 'Посещаемость подразделений',
      description: 'Сколько пришло из тех, кому день был рабочим: по дням и подразделениям — таблицей и графиком',
    },
  } satisfies Record<ReportType, { title: string; description: string }>,

  /** Значения нет. */
  empty: '—',

  /** Первая строка подзаголовка. */
  periodLine: (from: string, to: string): string =>
    from === to ? `За ${dateOnlyToDots(from)}` : `Период: ${dateOnlyToDots(from)} — ${dateOnlyToDots(to)}`,

  /** Строка подзаголовка отчёта с «+ архивные события» (ADR-0047, п. 17) — и в PDF. */
  subtitleWithArchive: 'Включая архивные события',

  /** Период задевает архив, а галочки нет: `boundary` — «01.03.2023» или «01.03.2023 03:00». */
  archiveNotIncluded: (boundary: string): string =>
    `События до ${boundary} в архиве и в отчёт не вошли. Чтобы учесть их, отметьте «+ архивные события».`,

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

  /** Табель и табель по дням (шаг 154) — общие тексты дня. Буквы — как в Т-13. */
  attendance: {
    /** Отработанное время неизвестно: нет выхода. */
    unknownWorked: '?',
    /** Прогул. */
    absentCode: 'НН',
    /** Выходной или праздник. */
    dayOffCode: 'В',
    /** Буква вида отсутствия: «ОТ», «Б», «К», «ОГ», «ДР». */
    absenceCode: (kind: AbsenceKind): string => ABSENCE_CODES[kind].code,
    /** «отпуск: 01.11.2026 — 14.11.2026». */
    absenceHint: (kind: AbsenceKind, from: string, to: string): string =>
      `${ABSENCE_CODES[kind].name}: ${dateOnlyToDots(from)} — ${dateOnlyToDots(to)}`,
    absentHint: 'рабочий день без проходов',
    dayOffHint: 'выходной',
    holidayHint: 'праздник',
    noScheduleHint: 'нет графика',
    /** «пришёл 09:07 (опоздание 7 мин)». */
    arrived: (time: string, lateMinutes: number): string =>
      lateMinutes > 0 ? `пришёл ${time} (опоздание ${lateMinutes} мин)` : `пришёл ${time}`,
    /** «ушёл 17:30 (ранний уход 30 мин)». */
    left: (time: string, earlyMinutes: number): string =>
      earlyMinutes > 0 ? `ушёл ${time} (ранний уход ${earlyMinutes} мин)` : `ушёл ${time}`,
    /** Время на другой день, чем день табеля (ночная смена): «08:10 (15.10)». */
    timeOnDate: (time: string, dayMonth: string): string => `${time} (${dayMonth})`,
    insideNow: 'сейчас на объекте',
    /** Отметки дня — подсказка сетки и колонка «Отметки» табеля по дням. */
    marks: {
      noExit: 'нет выхода',
      noEntry: 'вход мимо размеченных дверей',
      workedOnDayOff: 'работа в выходной',
      duringAbsence: (kind: AbsenceKind): string => DURING_ABSENCE[kind],
      anomalies: (count: number): string => `аномалий: ${count}`,
      absent: 'прогул',
      absence: (kind: AbsenceKind): string => ABSENCE_CODES[kind].name,
    },
    /** Подсказки и отметки дня — через запятую. */
    joinMarks: (marks: readonly string[]): string => marks.join(', '),
    /** Строка-группа подразделения сетки: «Склад — 12 чел.». */
    departmentGroup: (name: string, count: number): string => `${name} — ${formatReportCount(count)} чел.`,
    kpis: {
      personas: 'Сотрудников',
      hours: 'Отработано часов',
      late: 'Опозданий',
      absent: 'Прогулов',
    },
    // Буквы отсутствий — из словаря видов (`WORK_TIME_MESSAGES.absenceKinds`): заказчик меняет их в одном месте.
    legendNote: `Обозначения: НН — прогул; ${Object.values(ABSENCE_CODES)
      .map((kind) => `${kind.code} — ${kind.name}`)
      .join('; ')}; В — выходной или праздник; ? — нет выхода, время не посчитано. Наведите на день — время прихода и ухода`,
    noScheduleNote: (count: number): string =>
      `У ${formatReportCount(count)} ${personasGenitive(count)} нет графика работы — опоздания и прогулы не считаются`,
    /** Двери, где выход только кнопкой (ADR-0031, п. 7): кнопка человека не знает. */
    exitButtonNote: (doors: readonly string[]): string =>
      `Выход только по кнопке: ${scopeNames(doors)}. Кто выходит через эти двери, получает отметку «нет выхода» — ` +
      'отработанное время за такой день не считается',
  },

  /** «Табель» (шаг 154) — месяц сеткой. */
  timesheet: {
    columns: {
      persona: 'Сотрудник',
      workedDays: 'Дней',
      hours: 'Часов',
      late: 'Опозд.',
      absent: 'Прогул',
    },
    /** Заголовок колонки дня — число месяца. */
    dayTitle: (date: string): string => String(Number(date.slice(8, 10))),
  },

  /** «Табель по дням» (шаг 154). */
  timesheetDays: {
    columns: {
      date: 'Дата',
      plan: 'План',
      firstIn: 'Пришёл',
      lastOut: 'Ушёл',
      worked: 'Отработано',
      late: 'Опоздание',
      earlyLeave: 'Ранний уход',
      marks: 'Отметки',
    },
    /** «Иванов И. И. — Склад». */
    personaGroup: (name: string, department: string): string => `${name} — ${department}`,
    /** «01.10.2026, чт»; `weekday` — 0 = Пн. */
    date: (date: string, weekday: number): string => `${dateOnlyToDots(date)}, ${WEEKDAYS_SHORT[weekday]}`,
    plan: {
      /** «09:00–18:00». */
      shift: (start: string, end: string): string => `${start}–${end}`,
      /** Смена через полночь: «20:00→08:00». */
      overnight: (start: string, end: string): string => `${start}→${end}`,
      norm: (hours: string): string => `норма ${hours}`,
      dayOff: 'выходной',
      noSchedule: 'нет графика',
    },
    total: 'Итого',
    /** «явок: 20, прогулов: 1». */
    totalMarks: (workedDays: number, absentDays: number): string => `явок: ${workedDays}, прогулов: ${absentDays}`,
    truncatedNote: (limit: number): string =>
      `Показаны первые ${formatReportCount(limit)} дней — сузьте период или выберите меньше сотрудников`,
  },

  /** «Опоздания и ранние уходы» (шаг 155). */
  lateness: {
    sections: {
      personas: 'По сотрудникам',
      cases: 'Все случаи',
    },
    columns: {
      persona: 'Сотрудник',
      department: 'Подразделение',
      lateCount: 'Опозданий',
      lateTotal: 'Всего опозданий',
      earlyCount: 'Ранних уходов',
      earlyTotal: 'Всего',
      absent: 'Прогулов',
      date: 'Дата',
      what: 'Что',
      planned: 'По графику',
      actual: 'Факт',
      by: 'На сколько',
    },
    kinds: {
      late: 'Опоздание',
      early: 'Ранний уход',
    },
    /** Подзаголовок: какие случаи отброшены порогом. */
    thresholdLine: (minutes: number): string => `Не короче ${formatLateness(minutes)}`,
    kpis: {
      late: 'Опозданий',
      latePersonas: 'Сотрудников опаздывали',
      averageLate: 'Среднее опоздание',
      early: 'Ранних уходов',
    },
    toleranceNote: 'Опоздания и ранние уходы в пределах допуска графика не считаются',
    noExitNote: 'Дни с отметкой «нет выхода» не дают ранних уходов: время ухода неизвестно',
    truncatedNote: (limit: number): string =>
      `Показаны первые ${formatReportCount(limit)} случаев — сузьте период, область или поднимите порог`,
  },

  /** «Не пришли сегодня» (шаг 155). */
  notArrived: {
    /** Подзаголовок вместо периода: «На 09:20». */
    asOfLine: (time: string): string => `На ${time}`,
    columns: {
      persona: 'Сотрудник',
      department: 'Подразделение',
      shiftStart: 'Начало смены',
      lateBy: 'Опаздывает на',
    },
    kpis: {
      notArrived: 'Не пришли',
      planned: 'Запланировано сегодня',
    },
    truncatedNote: (limit: number): string => `Показаны первые ${formatReportCount(limit)} чел. — сузьте область`,
  },

  /** «Нарушения» (шаг 156). */
  violations: {
    sections: {
      denied: 'Отказы в доступе',
      doorAlarms: 'Тревоги дверей',
      dayOff: 'Работа в выходные и праздники',
      noExit: 'Дни без выхода',
      /** Раздел — «сейчас», независимо от периода: «… — на 14.10.2026 15:20». */
      overDay: (date: string, time: string): string => `Сейчас на объекте дольше суток — на ${date} ${time}`,
    },
    columns: {
      who: 'Кто',
      denied: 'Отказов',
      doors: 'Двери',
      last: 'Последний',
      door: 'Дверь',
      breakIn: 'Взлом',
      heldOpen: 'Дверь долго открыта',
      lastAlarm: 'Последняя тревога',
      persona: 'Сотрудник',
      date: 'Дата',
      firstIn: 'Пришёл',
      lastOut: 'Ушёл',
      worked: 'Отработано',
      days: 'Дней',
      lastDay: 'Последний такой день',
      department: 'Подразделение',
      zone: 'Зона',
      since: 'С какого времени',
    },
    /** Отказ без сотрудника — по номеру карты, иначе по имени с терминала. */
    unknownCard: (cardNo: string): string => `Неизвестный — карта ${cardNo}`,
    unknownName: (name: string): string => `Неизвестный — ${name}`,
    unknown: 'Неизвестный',
    /** «Проходная, Склад, Офис и ещё 2». */
    doors: (names: readonly string[]): string =>
      names.length <= DOORS_SHOWN
        ? names.join(', ')
        : `${names.slice(0, DOORS_SHOWN).join(', ')} и ещё ${names.length - DOORS_SHOWN}`,
    kpis: {
      denied: 'Отказов',
      alarms: 'Тревог дверей',
      dayOff: 'Дней работы в выходные',
      noExit: 'Дней без выхода',
    },
    /** Пустой раздел не выводится — вместо него строка в примечаниях. */
    emptyNotes: {
      denied: 'Отказов в доступе нет',
      doorAlarms: 'Тревог дверей нет',
      dayOff: 'Работы в выходные и праздники нет',
      noExit: 'Дней без выхода нет',
      overDay: 'Дольше суток на объекте никого нет',
    },
    noExitNote: 'Дни без выхода: чаще всего — выход по кнопке или проход вслед за другим',
    truncatedNote: (limit: number): string =>
      `В разделах показаны первые ${formatReportCount(limit)} строк — сузьте период или область`,
  },

  /** «Посещаемость подразделений» (шаг 156). */
  departmentAttendance: {
    chartTitle: 'Явка по дням, %',
    columns: {
      department: 'Подразделение',
      personas: 'Сотрудников',
      average: 'Средняя явка',
    },
    total: 'Итого',
    /** Подпись столбца графика: «01.10». */
    barLabel: (date: string): string => dateOnlyToDots(date).slice(0, 5),
    /** «пришли 23 из 25, в отпуске 2, прогулов 1». */
    dayHint: (came: number, planned: number, absences: Readonly<Partial<Record<AbsenceKind, number>>>, absent: number): string =>
      [
        `пришли ${formatReportCount(came)} из ${formatReportCount(planned)}`,
        ...Object.entries(absences).flatMap(([kind, count]) =>
          count ? [`${ABSENT_FOR[kind as AbsenceKind]} ${formatReportCount(count)}`] : [],
        ),
        ...(absent > 0 ? [`прогулов ${formatReportCount(absent)}`] : []),
      ].join(', '),
    /** Подсказка дня графика: «01.10, ср: пришли 23 из 25». */
    barHint: (date: string, weekday: number, detail: string): string =>
      `${dateOnlyToDots(date).slice(0, 5)}, ${WEEKDAYS_SHORT[weekday]}: ${detail}`,
    noPlannedHint: 'нет запланированных',
    kpis: {
      average: 'Средняя явка',
      worst: 'Худший день',
      absent: 'Прогулов',
      absence: 'Дней отсутствия',
    },
    /** «71 % (03.10)». */
    worstValue: (percent: number, date: string): string => `${formatPercent(percent)} (${dateOnlyToDots(date).slice(0, 5)})`,
    explainNote:
      'Явка — сколько пришли из тех, кому день был рабочим по графику. Отпуск, больничный и другие отсутствия явку не ' +
      'снижают. Сегодня считаются только те, чья смена уже началась',
  },

  /** График отчёта (шаг 156): подписи единиц и значений — экран и PDF. */
  chart: {
    units: CHART_UNITS,
    value: chartValue,
    /** Подпись линии нормы: «норма 90 %». */
    target: (value: number, unit: ReportChartUnit): string => `норма ${chartValue(value, unit)}`,
  },
} as const;
