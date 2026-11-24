/** Тексты интерфейса — секции `workTime`. Правила словаря — `ui/index.ts`. */

import { formatTimeOfDay } from '../../schedules/intervals';
import type {
  WorkCalculation,
  WorkDayDefinition,
  WorkScheduleDefinition,
  WorkScheduleKind,
} from '../../work-time/schedule';
import type { HolidayKind } from '../../work-time/holidays';
import { pluralForm } from './internal';
import { pluralizeCalendar, pluralizeDays, pluralizeEmployees } from './format';
import { UI_MESSAGES } from './index';

/** Раздел «Рабочее время» (шаг 151): графики работы, редактор с предпросмотром, производственный календарь. */
export const workTimeMessages = {
  title: 'Рабочее время',
  tabSchedules: 'Графики',
  tabCalendar: 'Календарь',
  tabAbsences: 'Отсутствия',

  // Список графиков
  createSchedule: 'Новый график',
  createFirstSchedule: 'Создать первый график',
  emptySchedules: 'Графиков работы пока нет',
  emptySchedulesHint: 'В редакторе есть шаблоны: пятидневка, 2/2, сутки через трое, свободный график',
  columnName: 'Название',
  columnKind: 'Вид',
  columnSummary: 'Кратко',
  columnUsage: 'Применяется',
  kindBadges: {
    weekly: 'Пятидневка',
    cycle: 'Сменный',
    flexible: 'Свободный',
  } satisfies Record<WorkScheduleKind, string>,
  /** «Пн–Пт 09:00–18:00, перерыв 60 мин», «Цикл 4 дня: 08:00–08:00 и 3 выходных», «Пн–Пт по 8 ч». */
  scheduleSummary: (schedule: WorkScheduleDefinition) => workScheduleSummary(schedule),
  /** «3 подразделения · 12 сотрудников»; ничего — «Не назначен». */
  usageLine: (departments: number, personas: number) => {
    const parts = [
      ...(departments > 0 ? [`${departments} ${pluralizeDepartments(departments)}`] : []),
      ...(personas > 0 ? [`${personas} ${pluralizeEmployees(personas)}`] : []),
    ];
    return parts.length > 0 ? parts.join(' · ') : 'Не назначен';
  },
  confirmDeleteTitle: 'Удаление графика',
  confirmDeleteMessage: (name: string) => `График «${name}» будет удалён.`,
  confirmDeleteInUseMessage: (name: string, usage: string) =>
    `График «${name}» назначен: ${usage}. Удалить его можно, только когда ни одно назначение на него не ссылается — ` +
    'сначала назначьте другой график.',
  deleted: 'График удалён',

  // Редактор
  backToList: 'К графикам',
  newSchedule: 'Новый график',
  created: 'График создан',
  updated: 'График сохранён',
  leaveTitle: 'Уйти без сохранения?',
  leaveMessage: 'Изменения графика не сохранены и будут потеряны.',
  leaveConfirm: 'Уйти без сохранения',
  name: 'Название',
  namePlaceholder: 'Например, «Офис 9–18»',
  kind: 'Вид графика',
  kindTitles: {
    weekly: 'По дням недели',
    cycle: 'Сменный цикл',
    flexible: 'Свободный',
  } satisfies Record<WorkScheduleKind, string>,
  kindDescriptions: {
    weekly: 'Офис, пятидневка',
    cycle: '2/2, сутки через трое',
    flexible: 'Только норма часов, без времени прихода (опоздания не считаются)',
  } satisfies Record<WorkScheduleKind, string>,
  templates: 'Заполнить по шаблону',
  templateNames: {
    fiveDay: 'Пятидневка 9:00–18:00',
    twoByTwo: '2/2 по 12 ч с 08:00',
    dayThree: 'Сутки через трое с 08:00',
    flexible8: 'Свободный 8 ч',
  },
  templateConfirmTitle: 'Заменить дни по шаблону?',
  templateConfirmMessage: (template: string) => `Дни графика заменятся шаблоном «${template}». Ваши правки дней пропадут.`,
  templateConfirm: 'Заменить',
  daysTitle: 'Дни',
  copyMondayToWeekdays: 'Как в понедельник → все будни',
  cycleDay: (index: number) => `День ${index}`,
  columnDay: 'День',
  columnWorking: 'Рабочий',
  columnStart: 'Начало',
  columnEnd: 'Конец',
  columnBreak: 'Перерыв, мин',
  columnNorm: 'Норма, ч:мм',
  workingSwitch: (day: string) => `${day}: рабочий день`,
  nextDay: '+1 день',
  /** Длительность смены у поля «конец»: «9 ч», «7 ч 30 мин». */
  duration: (minutes: number) => formatWorkHours(minutes),
  invalidTime: 'Формат ЧЧ:ММ',
  invalidNorm: 'Формат Ч:ММ, не больше 24:00',
  cycleLength: 'Длина цикла, дней',
  cycleAnchor: 'Первый день цикла',
  cycleAnchorHint: 'В этот день — день 1',
  tolerancesTitle: 'Допуски',
  lateTolerance: 'Опоздание не считается до, мин',
  earlyTolerance: 'Ранний уход не считается до, мин',
  calculation: 'Подсчёт отработанного',
  calculationTitles: {
    firstLast: 'Первый вход — последний выход (рекомендуется)',
    intervals: 'Сумма интервалов на объекте',
  } satisfies Record<WorkCalculation, string>,
  calculationDescriptions: {
    firstLast: 'От первого прохода внутрь до последнего наружу',
    intervals: 'Точнее, но любой пропущенный выход портит день',
  } satisfies Record<WorkCalculation, string>,
  respectHolidays: 'Учитывать праздники',
  respectHolidaysCycleHint: 'Выключено — смены идут и в праздники (суточная охрана)',
  respectHolidaysAlways: 'Праздники производственного календаря у этого вида учитываются всегда',

  // Предпросмотр
  previewTitle: 'Предпросмотр',
  previewHint: 'Как график ляжет на календарь — с праздниками и переносами',
  previewNoAnchor: 'Укажите первый день цикла — без него не понять, на какие даты приходятся смены',
  /** «В месяце: 22 рабочих дня, 176 ч». */
  monthTotals: (days: number, minutes: number) =>
    `В месяце: ${days} ${pluralizeWorkDays(days)}, ${formatWorkHours(minutes)}`,
  /** Подписи в клетке дня: «9–18», «08→», «8 ч», «−1 ч». */
  shortenedMark: '−1 ч',
  normMark: (minutes: number) => formatWorkHours(minutes),
  dayTooltipShift: (start: string, end: string, nextDay: boolean) => `${start}–${end}${nextDay ? ' (+1 день)' : ''}`,
  dayTooltipShortened: 'Сокращённый день — на час короче',
  /** weekday — из `weekdaysAccusative`: «Рабочий перенос: работают как во вторник». */
  dayTooltipTransfer: (weekday: string) => `Рабочий перенос: работают как ${weekday}`,
  weekdaysAccusative: ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'],
  legendWork: 'рабочий',
  legendHoliday: 'праздник',
  legendShort: 'сокращённый',
  legendTransfer: 'перенос',

  // Календарь
  previousYear: 'Предыдущий год',
  nextYear: 'Следующий год',
  addHoliday: 'Добавить праздник',
  addFixedHolidays: 'Добавить фиксированные праздники РФ',
  fixedHolidaysAdded: (count: number) => `Добавлено ${count} ${pluralizeDates(count)}`,
  holidaysTitle: (year: number) => `Праздники и переносы ${year} года`,
  holidaysEmpty: 'В этом году дней календаря нет',
  holidaysEmptyHint: 'Добавьте фиксированные праздники РФ, а переносы — по постановлению правительства на год',
  columnDate: 'Дата',
  columnHolidayKind: 'Вид',
  columnHolidayName: 'Название',
  holidayKindBadges: {
    holiday: 'Праздник',
    workday: 'Рабочий перенос',
    short: 'Сокращённый',
  } satisfies Record<HolidayKind, string>,
  /** «вместо: понедельник» у переноса. */
  replacesLine: (weekday: string) => `вместо: ${weekday.toLowerCase()}`,
  holidayModalCreate: 'Новый день календаря',
  holidayModalEdit: 'День календаря',
  holidayDate: 'Дата',
  holidayKind: 'Вид дня',
  holidayKindTitles: {
    holiday: 'Праздник — выходной',
    workday: 'Рабочий перенос',
    short: 'Сокращённый',
  } satisfies Record<HolidayKind, string>,
  holidayKindDescriptions: {
    holiday: 'Нерабочий день для пятидневки и свободного графика',
    workday: 'Выходной стал рабочим: работают по графику выбранного дня недели',
    short: 'Предпраздничный — на час короче',
  } satisfies Record<HolidayKind, string>,
  holidayName: 'Название',
  holidayNamePlaceholder: 'Например, «Перенос с 3 января»',
  /** Варианты — `weekdaysAccusative`: «Работают как — во вторник». */
  holidayReplacesWeekday: 'Работают как',
  holidaySaved: 'День календаря сохранён',
  holidayDeleted: 'День календаря удалён',
  holidayDeleteTitle: 'Удаление дня календаря',
  holidayDeleteMessage: (date: string, name: string) => `«${name}» (${date}) будет удалён из календаря.`,
  selectDate: 'Выберите дату',

  /** Назначение графика подразделению и сотруднику (шаг 152). */
  assignment: {
    blockTitle: 'Рабочее время',
    /** Ссылка из карточки сотрудника на «Табель по дням» за этот месяц (шаг 154). */
    timesheetLink: 'Табель за месяц',
    drawerSubtitle: 'Действует на сотрудников подразделения и вложенных, у кого нет личного графика',
    current: 'Сейчас',
    history: 'История',
    historyEmpty: 'Назначений ещё не было',
    /** «по подразделению «Склад»» — откуда график. */
    fromDepartment: (name: string) => `по подразделению «${name}»`,
    notAssigned: 'не назначен',
    /** Первый вариант в выборе графика сотрудника и строка истории с `null`. */
    asDepartment: 'Как у подразделения',
    /** Строка истории: «с 01.10.2026 — 5/2 офис». */
    historyRow: (date: string, name: string) => `с ${date} — ${name}`,
    /** Бейдж будущей строки: «с 01.11». */
    pendingBadge: (date: string) => `с ${date}`,
    activeHint: 'Действующее назначение не удаляется — назначьте другой график с нужной даты',
    change: 'Изменить график',
    cancelPending: 'Отменить',
    cancelPendingTitle: 'Отмена назначения',
    cancelPendingMessage: (date: string, name: string) => `Назначение с ${date} — ${name} — будет отменено.`,
    cancelPendingConfirm: 'Отменить назначение',
    cancelled: 'Назначение отменено',
    modalTitle: 'Изменение графика',
    schedule: 'График',
    selectSchedule: 'Выберите график',
    validFrom: 'С даты',
    validFromHint: 'Прошлые месяцы закрыты',
    saved: 'График назначен',
    preview: 'Что изменится',
    /** Подписи для `assignmentChange`: имя графика в кавычках или слова. */
    quoted: (name: string) => `«${name}»`,
    noneLabel: 'без графика',
    asDepartmentLabel: 'как у подразделения',
    /** «С 15.10 вместо «5/2 офис» — «2/2 по 12 ч»». */
    assignmentChange: (from: string, oldName: string, newName: string) => `С ${from} вместо ${oldName} — ${newName}`,
    noChange: 'Ничего не изменится: этот график уже действует с этой даты',
    noSchedules: 'Графиков работы пока нет — создайте их на вкладке «Графики»',
  },

  /** Отсутствия: блок карточки, вкладка, окно (шаг 152). */
  absences: {
    blockTitle: 'Отсутствия',
    blockEmpty: 'Ближайших отсутствий нет',
    all: 'Все отсутствия',
    add: 'Добавить',
    create: 'Добавить отсутствие',
    empty: 'Отсутствий за период нет',
    emptyHint: 'Отпуска, больничные и командировки — чтобы табель не считал их прогулом',
    /** «ОТ Отпуск» — буква табеля и название. */
    kindLabel: (code: string, name: string) => `${code} ${name.charAt(0).toUpperCase()}${name.slice(1)}`,
    /** «01.11.2026 – 14.11.2026». */
    period: (from: string, to: string) => `${from} – ${to}`,
    /** «14 дней». */
    daysCount: (count: number) => `${count} ${pluralizeDays(count)}`,
    /** Под периодом в окне: «14 календарных дней». */
    calendarDays: (count: number) => `${count} ${pluralizeCalendar(count)} ${pluralizeDays(count)}`,
    filterPeriod: 'Период',
    filterDepartments: 'Подразделения',
    filterDepartmentsHint: 'Вместе с вложенными',
    filterPersonas: 'Сотрудники',
    filterPersonasPlaceholder: 'ФИО или табельный номер',
    any: 'Все',
    columnPersona: 'Сотрудник',
    columnDepartment: 'Подразделение',
    columnKind: 'Вид',
    columnFrom: 'С',
    columnTo: 'По',
    columnDays: 'Дней',
    columnNote: 'Комментарий',
    personaDeleted: 'удалён',
    menuActions: 'Действия с отсутствием',
    modalCreate: 'Новое отсутствие',
    modalEdit: 'Отсутствие',
    persona: 'Сотрудник',
    selectPersona: 'Выберите сотрудника',
    kind: 'Вид',
    dates: 'Период',
    datesPlaceholder: 'С — по',
    selectDates: 'Выберите даты',
    note: 'Комментарий',
    noteCounter: (length: number, max: number) => `${length} / ${max}`,
    openOverlapping: 'Открыть пересекающееся',
    nothingFound: 'Никого не нашли',
    created: 'Отсутствие добавлено',
    updated: 'Отсутствие сохранено',
    deleted: 'Отсутствие удалено',
    deleteTitle: 'Удаление отсутствия',
    deleteMessage: (fio: string, period: string) => `${fio}: отсутствие ${period} будет удалено.`,
  },
} as const;

function pluralizeDepartments(count: number): string {
  return pluralForm(count, 'подразделение', 'подразделения', 'подразделений');
}

function pluralizeWorkDays(count: number): string {
  return pluralForm(count, 'рабочий день', 'рабочих дня', 'рабочих дней');
}

function pluralizeDaysOff(count: number): string {
  return pluralForm(count, 'выходной', 'выходных', 'выходных');
}

function pluralizeDates(count: number): string {
  return pluralForm(count, 'дата', 'даты', 'дат');
}

/** Часы рабочего времени: «8 ч», «7 ч 30 мин», «45 мин». */
function formatWorkHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

/** Описание рабочего дня графика для «Кратко»: «09:00–18:00, перерыв 60 мин», «по 8 ч». */
function workDayLabel(kind: WorkScheduleKind, day: WorkDayDefinition): string {
  const duration = day.durationMinutes ?? 0;
  if (kind === 'flexible' || day.startMinute === null) return `по ${formatWorkHours(duration)}`;
  const end = (day.startMinute + duration) % 1440;
  const range = `${formatTimeOfDay(day.startMinute)}–${formatTimeOfDay(end)}`;
  return day.breakMinutes > 0 ? `${range}, перерыв ${day.breakMinutes} мин` : range;
}

/**
 * Краткое описание графика в списке (шаг 151). По дням недели — подряд идущие
 * дни с одинаковым временем сливаются в диапазон («Пн–Пт»); цикл — смены по
 * порядку и число выходных.
 */
function workScheduleSummary(schedule: WorkScheduleDefinition): string {
  const working = schedule.days.filter((day) => day.isWorking && day.durationMinutes !== null);
  if (working.length === 0) return 'Нет рабочих дней';

  if (schedule.kind === 'cycle') {
    const length = schedule.cycleLength ?? schedule.days.length;
    const shifts: { label: string; count: number }[] = [];
    for (const day of working) {
      const label = workDayLabel(schedule.kind, day);
      const last = shifts.at(-1);
      if (last?.label === label) last.count += 1;
      else shifts.push({ label, count: 1 });
    }
    const shiftText = shifts.map((shift) => (shift.count > 1 ? `${shift.label} ×${shift.count}` : shift.label)).join(', ');
    const off = length - working.length;
    return `Цикл ${length} ${pluralizeDays(length)}: ${shiftText}${off > 0 ? ` и ${off} ${pluralizeDaysOff(off)}` : ''}`;
  }

  const short = UI_MESSAGES.weekdays.short;
  const groups: { from: number; to: number; label: string }[] = [];
  for (let dayIndex = 1; dayIndex <= 7; dayIndex += 1) {
    const day = working.find((candidate) => candidate.dayIndex === dayIndex);
    if (!day) continue;
    const label = workDayLabel(schedule.kind, day);
    const last = groups.at(-1);
    if (last && last.to === dayIndex - 1 && last.label === label) last.to = dayIndex;
    else groups.push({ from: dayIndex, to: dayIndex, label });
  }
  return groups
    .map((group) => {
      const days = group.from === group.to ? short[group.from - 1] : `${short[group.from - 1]}–${short[group.to - 1]}`;
      return `${days} ${group.label}`;
    })
    .join('; ');
}
