import {
  formatTimeOfDay,
  MINUTES_PER_DAY,
  parseTimeOfDay,
  WORK_CYCLE_MAX_LENGTH,
  WORK_CYCLE_MIN_LENGTH,
  type SaveWorkScheduleDto,
  type WorkCalculation,
  type WorkDayDefinition,
  type WorkScheduleDefinition,
  type WorkScheduleItem,
  type WorkScheduleKind,
} from '@reflex/shared';

/**
 * Состояние формы графика работы (шаг 151). Время в форме — строками «ЧЧ:ММ»
 * (так их держат `TimeInput` и поле нормы), в DTO — минутами: начало и
 * длительность, как в БД (ADR-0031, п. 2). Конец ≤ начала — смена через полночь.
 */

/** День в форме. Значения выходного не стираются: включил обратно — время на месте. */
export interface DayFormValue {
  isWorking: boolean;
  start: string;
  end: string;
  /** `NumberInput` отдаёт '' у пустого поля. */
  breakMinutes: number | string;
  /** Норма свободного графика, «Ч:ММ». */
  norm: string;
}

export interface WorkScheduleFormValues {
  name: string;
  kind: WorkScheduleKind;
  cycleLength: number | string;
  cycleAnchor: string | null;
  lateToleranceMinutes: number | string;
  earlyToleranceMinutes: number | string;
  calculation: WorkCalculation;
  respectHolidays: boolean;
  days: DayFormValue[];
}

export const TEMPLATE_IDS = ['fiveDay', 'twoByTwo', 'dayThree', 'flexible8'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

const DEFAULT_START = '09:00';
const DEFAULT_END = '18:00';
const DEFAULT_NORM = '8:00';
const WEEK_LENGTH = 7;

function workDay(start: string, end: string, breakMinutes: number): DayFormValue {
  return { isWorking: true, start, end, breakMinutes, norm: DEFAULT_NORM };
}

function offDay(): DayFormValue {
  return { isWorking: false, start: DEFAULT_START, end: DEFAULT_END, breakMinutes: 0, norm: DEFAULT_NORM };
}

function normDay(norm: string): DayFormValue {
  return { isWorking: true, start: DEFAULT_START, end: DEFAULT_END, breakMinutes: 0, norm };
}

/** Что шаблон меняет в форме: вид, цикл и дни. Название, допуски и подсчёт — не трогает. */
export type TemplateValues = Pick<WorkScheduleFormValues, 'kind' | 'cycleLength' | 'cycleAnchor' | 'respectHolidays' | 'days'>;

/** Шаблоны «Заполнить по шаблону»; у цикла первый день — сегодня. */
export function templateValues(id: TemplateId, today: string): TemplateValues {
  switch (id) {
    case 'fiveDay':
      return {
        kind: 'weekly',
        cycleLength: 4,
        cycleAnchor: null,
        respectHolidays: true,
        days: [...Array.from({ length: 5 }, () => workDay('09:00', '18:00', 60)), offDay(), offDay()],
      };
    case 'twoByTwo':
      return {
        kind: 'cycle',
        cycleLength: 4,
        cycleAnchor: today,
        respectHolidays: false,
        days: [workDay('08:00', '20:00', 0), workDay('08:00', '20:00', 0), offDay(), offDay()],
      };
    case 'dayThree':
      return {
        kind: 'cycle',
        cycleLength: 4,
        cycleAnchor: today,
        respectHolidays: false,
        days: [workDay('08:00', '08:00', 0), offDay(), offDay(), offDay()],
      };
    case 'flexible8':
      return {
        kind: 'flexible',
        cycleLength: 4,
        cycleAnchor: null,
        respectHolidays: true,
        days: [...Array.from({ length: 5 }, () => normDay('8:00')), offDay(), offDay()],
      };
  }
}

/** Новый график — пятидневка: предпросмотр сразу не пустой. */
export function emptyFormValues(today: string): WorkScheduleFormValues {
  return {
    name: '',
    lateToleranceMinutes: 0,
    earlyToleranceMinutes: 0,
    calculation: 'firstLast',
    ...templateValues('fiveDay', today),
  };
}

export function scheduleToFormValues(schedule: WorkScheduleItem): WorkScheduleFormValues {
  return {
    name: schedule.name,
    kind: schedule.kind,
    cycleLength: schedule.cycleLength ?? 4,
    cycleAnchor: schedule.cycleAnchor,
    lateToleranceMinutes: schedule.lateToleranceMinutes,
    earlyToleranceMinutes: schedule.earlyToleranceMinutes,
    calculation: schedule.calculation,
    respectHolidays: schedule.respectHolidays,
    days: schedule.days.map(dayToForm),
  };
}

function dayToForm(day: WorkDayDefinition): DayFormValue {
  if (!day.isWorking || day.durationMinutes === null) return offDay();
  if (day.startMinute === null) return { ...normDay(formatNorm(day.durationMinutes)), breakMinutes: day.breakMinutes };
  return {
    ...workDay(formatTimeOfDay(day.startMinute), formatTimeOfDay((day.startMinute + day.durationMinutes) % MINUTES_PER_DAY), day.breakMinutes),
    norm: formatNorm(day.durationMinutes),
  };
}

/** Число дней графика: неделя или длина цикла. */
export function expectedDayCount(kind: WorkScheduleKind, cycleLength: number | string): number {
  if (kind !== 'cycle') return WEEK_LENGTH;
  const length = Number(cycleLength);
  return Number.isInteger(length) && length >= WORK_CYCLE_MIN_LENGTH && length <= WORK_CYCLE_MAX_LENGTH ? length : WEEK_LENGTH;
}

/** Дни под новую длину: лишние отрезаются, недостающие — выходные. */
export function resizeDays(days: readonly DayFormValue[], length: number): DayFormValue[] {
  return Array.from({ length }, (_, index) => days[index] ?? offDay());
}

/**
 * Смена вида: дни подгоняются под неделю или цикл. Между «по дням недели» и
 * «свободным» норма и время переносятся друг в друга — переключение туда и
 * обратно не теряет часы.
 */
export function daysForKind(values: WorkScheduleFormValues, kind: WorkScheduleKind): DayFormValue[] {
  const days = resizeDays(values.days, expectedDayCount(kind, values.cycleLength));
  if (kind === 'flexible' && values.kind !== 'flexible') {
    return days.map((day) => {
      const duration = shiftDuration(day.start, day.end);
      return duration === null ? day : { ...day, norm: formatNorm(duration) };
    });
  }
  if (kind !== 'flexible' && values.kind === 'flexible') {
    return days.map((day) => {
      const start = parseTimeOfDay(day.start);
      const norm = parseNorm(day.norm);
      return start === null || norm === null ? day : { ...day, end: formatTimeOfDay((start + norm) % MINUTES_PER_DAY) };
    });
  }
  return days;
}

/** Длительность смены по началу и концу; конец ≤ начала — следующий день (равны — сутки). */
export function shiftDuration(start: string, end: string): number | null {
  const startMinute = parseStart(start);
  const endMinute = parseTimeOfDay(end);
  if (startMinute === null || endMinute === null) return null;
  const duration = endMinute - startMinute;
  return duration > 0 ? duration : duration + MINUTES_PER_DAY;
}

/** Смена кончается на следующий день — бейдж «+1 день». */
export function endsNextDay(start: string, end: string): boolean {
  const startMinute = parseStart(start);
  const endMinute = parseTimeOfDay(end);
  return startMinute !== null && endMinute !== null && endMinute <= startMinute;
}

/** Начало смены: '24:00' — уже не начало дня. */
function parseStart(value: string): number | null {
  const minutes = parseTimeOfDay(value);
  return minutes === null || minutes >= MINUTES_PER_DAY ? null : minutes;
}

/** Норма «Ч:ММ» или просто «Ч» → минуты, 1..1440. */
export function parseNorm(value: string): number | null {
  const trimmed = value.trim();
  const minutes = /^\d{1,2}$/.test(trimmed) ? Number(trimmed) * 60 : parseTimeOfDay(trimmed);
  return minutes === null || minutes < 1 || minutes > MINUTES_PER_DAY ? null : minutes;
}

function formatNorm(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

function toNumber(value: number | string): number {
  return value === '' ? Number.NaN : Number(value);
}

export interface BuiltSchedule {
  dto: SaveWorkScheduleDto;
  /** Поля формы с нераспознанным временем — «Формат ЧЧ:ММ». */
  invalidTimes: string[];
  invalidNorms: string[];
}

/**
 * Форма → DTO для `saveWorkScheduleSchema`. Нераспознанное время не
 * угадывается: день уходит с `null`, а поле получает ошибку формата.
 */
export function buildSchedule(values: WorkScheduleFormValues): BuiltSchedule {
  const invalidTimes: string[] = [];
  const invalidNorms: string[] = [];

  const days = values.days.map((day, index): WorkDayDefinition => {
    const dayIndex = index + 1;
    if (!day.isWorking) return { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 };

    const breakMinutes = toNumber(day.breakMinutes);
    if (values.kind === 'flexible') {
      const norm = parseNorm(day.norm);
      if (norm === null) invalidNorms.push(`days.${index}.norm`);
      return { dayIndex, isWorking: true, startMinute: null, durationMinutes: norm, breakMinutes };
    }

    const startMinute = parseStart(day.start);
    if (startMinute === null) invalidTimes.push(`days.${index}.start`);
    if (parseTimeOfDay(day.end) === null) invalidTimes.push(`days.${index}.end`);
    return { dayIndex, isWorking: true, startMinute, durationMinutes: shiftDuration(day.start, day.end), breakMinutes };
  });

  const dto = {
    name: values.name,
    kind: values.kind,
    cycleLength: values.kind === 'cycle' ? toNumber(values.cycleLength) : null,
    cycleAnchor: values.kind === 'cycle' ? values.cycleAnchor : null,
    lateToleranceMinutes: toNumber(values.lateToleranceMinutes),
    earlyToleranceMinutes: toNumber(values.earlyToleranceMinutes),
    calculation: values.calculation,
    // У пятидневки и свободного праздники действуют всегда (шаг 149) — флаг только у цикла.
    respectHolidays: values.kind === 'cycle' ? values.respectHolidays : true,
    days,
  } satisfies SaveWorkScheduleDto;

  return { dto, invalidTimes, invalidNorms };
}

/**
 * График для предпросмотра — из того, что уже введено. Нераспознанный день
 * считается выходным: календарь не должен пропадать, пока оператор печатает.
 * Цикл без первого дня — `null` (не на что положить смены).
 */
export function previewDefinition(values: WorkScheduleFormValues): WorkScheduleDefinition | null {
  const { dto } = buildSchedule(values);
  if (dto.kind === 'cycle' && (dto.cycleAnchor === null || !Number.isInteger(dto.cycleLength))) return null;
  return {
    ...dto,
    cycleLength: dto.kind === 'cycle' ? dto.days.length : null,
    days: dto.days.map((day) => {
      const usable =
        day.isWorking &&
        day.durationMinutes !== null &&
        (dto.kind === 'flexible' || day.startMinute !== null) &&
        Number.isFinite(day.breakMinutes) &&
        day.breakMinutes < day.durationMinutes;
      return usable ? day : { ...day, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 };
    }),
  };
}

/**
 * Путь ошибки схемы или сервера (`days.3.startMinute`) → поле формы: начало и
 * длительность — поля «начало» и «конец» (у свободного — «норма»).
 */
export function formFieldPath(path: string, kind: WorkScheduleKind): string {
  const match = /^days\.(\d+)\.(startMinute|durationMinutes)$/.exec(path);
  if (!match) return path;
  const [, index, field] = match;
  if (field === 'startMinute') return `days.${index}.start`;
  return kind === 'flexible' ? `days.${index}.norm` : `days.${index}.end`;
}
