/**
 * Расчёт дня табеля (шаг 153, ADR-0031, п. 6–7): проходы сотрудника + смены
 * по дням + отсутствия → строки дней: статус, первый вход, последний выход,
 * отработано, опоздание, ранний уход, недоработка, переработка, отметки.
 *
 * Одна функция на табель, опоздания и нарушения (шаги 154–156). Чистая: без
 * БД и без «сейчас» внутри — `now` приходит параметром. Местное время — только
 * через `time/zoned.ts`: от пояса процесса результат не зависит.
 *
 * Правила (номера — из задания шага 153):
 * 1. окно смены — `[начало − 4 ч, конец + 6 ч)`; проход в двух окнах — смене,
 *    к интервалу которой он ближе; вне окон смен — в местные сутки своего дня,
 *    если у дня нет смены, иначе игнорируется;
 * 2. вход — `from = null, to ≠ null`; выход — `from ≠ null, to = null`; оба
 *    заданы — переход между зонами (человек внутри);
 * 3–4. первый вход и последний выход окна, отметки `noEntry` и `noExit`;
 * 5–6. отработано способом `firstLast` или `intervals`, перерыв — от 4 ч;
 * 7–8. опоздание и ранний уход — полные минуты, если больше допуска;
 * 9–10. норма, недоработка, переработка;
 * 11. статус дня; 12. «сегодня, человек внутри».
 *
 * Решение заказчика (2026-10-14, ADR-0031, п. 6): в день отсутствия считаются
 * только времена и отметка `workedDuringAbsence` — нормы нет, опоздания,
 * раннего ухода, недоработки и переработки нет.
 */

import { addDays, zonedDateString, zonedDayStart, zonedInstant } from '../time/zoned';
import { ABSENCE_KINDS, type AbsenceKind } from './absences';
import type { PlannedDay, WorkCalculation } from './schedule';

/** Окно смены: столько минут до начала… */
export const EARLY_ARRIVAL_WINDOW = 240;
/** …и столько после конца. */
export const LATE_DEPARTURE_WINDOW = 360;
/** Перерыв вычитается, только если человек пробыл не меньше 4 ч — короче перерыва не бывает по ТК. */
export const BREAK_DEDUCT_AFTER = 240;

const MINUTE_MS = 60_000;

export interface AttendanceMove {
  /** ISO-момент; только состоявшиеся проходы С направлением, по возрастанию. */
  readonly at: string;
  /** Зона или null — снаружи. */
  readonly from: number | null;
  readonly to: number | null;
}

export interface AttendanceDayPlan {
  /** ГГГГ-ММ-ДД, дни периода подряд. */
  readonly date: string;
  readonly planned: PlannedDay | { readonly kind: 'noSchedule'; readonly date: string };
  readonly rules: {
    readonly calculation: WorkCalculation;
    readonly lateToleranceMinutes: number;
    readonly earlyToleranceMinutes: number;
  } | null;
}

export interface AttendanceInput {
  readonly timeZone: string;
  readonly now: Date;
  readonly days: readonly AttendanceDayPlan[];
  /** С запасом: от 00:00 дня ДО первого дня периода до 06:00 дня ПОСЛЕ последнего + длительность смены. */
  readonly moves: readonly AttendanceMove[];
  readonly absences: readonly { readonly kind: AbsenceKind; readonly dateFrom: string; readonly dateTo: string }[];
}

export type AttendanceStatus = 'worked' | 'absent' | 'absence' | 'dayOff' | 'holiday' | 'noSchedule' | 'pending' | 'future';

export interface AttendanceDay {
  readonly date: string;
  readonly status: AttendanceStatus;
  readonly absenceKind: AbsenceKind | null;
  readonly firstIn: string | null;
  readonly lastOut: string | null;
  /** null — неизвестно (нет выхода) или не работал. */
  readonly workedMinutes: number | null;
  readonly plannedMinutes: number | null;
  /** 0 — не опоздал (или в пределах допуска). */
  readonly lateMinutes: number;
  readonly earlyLeaveMinutes: number;
  readonly undertimeMinutes: number;
  readonly overtimeMinutes: number;
  readonly flags: {
    /** После последнего входа выхода не было. */
    readonly noExit: boolean;
    /** Первый проход окна — не вход снаружи (вошёл мимо размеченных дверей). */
    readonly noEntry: boolean;
    /** Только «intervals»: вход при «внутри», выход при «снаружи». */
    readonly anomalies: number;
    /** Проходы в выходной/праздник/без плана смены. */
    readonly workedOnDayOff: boolean;
    readonly workedDuringAbsence: boolean;
    /** Сегодня, окно не кончилось, человек внутри. */
    readonly insideNow: boolean;
  };
}

export interface AttendanceSummary {
  /** Дней со статусом `worked`. */
  readonly workedDays: number;
  readonly workedMinutes: number;
  /** Норма — только дни, когда человек должен был работать (без отсутствий). */
  readonly plannedMinutes: number;
  readonly lateCount: number;
  readonly lateMinutes: number;
  readonly earlyLeaveCount: number;
  readonly earlyLeaveMinutes: number;
  /** Прогулов — дней `absent`. */
  readonly absentDays: number;
  readonly absenceDays: Readonly<Record<AbsenceKind, number>>;
  readonly undertimeMinutes: number;
  readonly overtimeMinutes: number;
  readonly noExitDays: number;
}

interface Move {
  readonly at: string;
  readonly ms: number;
  readonly from: number | null;
  readonly to: number | null;
}

/** День периода с окном: смена — `[начало − 4 ч, конец + 6 ч)`, иначе местные сутки. */
interface DayFrame {
  readonly plan: AttendanceDayPlan;
  readonly shift: { readonly start: number; readonly end: number } | null;
  readonly windowStart: number;
  readonly windowEnd: number;
  readonly moves: Move[];
}

export function computeAttendance(input: AttendanceInput): AttendanceDay[] {
  const { timeZone } = input;
  const frames = input.days.map((plan) => frameFor(plan, timeZone));
  assignMoves(frames, input.moves, timeZone);

  const today = zonedDateString(input.now, timeZone);
  const now = input.now.getTime();
  return frames.map((frame) => computeDay(frame, input, today, now));
}

function frameFor(plan: AttendanceDayPlan, timeZone: string): DayFrame {
  const { planned, date } = plan;
  if (planned.kind === 'shift') {
    const endMinute = planned.startMinute + planned.durationMinutes;
    return {
      plan,
      shift: {
        start: zonedInstant(date, planned.startMinute, timeZone).getTime(),
        end: zonedInstant(date, endMinute, timeZone).getTime(),
      },
      windowStart: zonedInstant(date, planned.startMinute - EARLY_ARRIVAL_WINDOW, timeZone).getTime(),
      windowEnd: zonedInstant(date, endMinute + LATE_DEPARTURE_WINDOW, timeZone).getTime(),
      moves: [],
    };
  }
  return {
    plan,
    shift: null,
    windowStart: zonedDayStart(date, timeZone).getTime(),
    windowEnd: zonedDayStart(addDays(date, 1), timeZone).getTime(),
    moves: [],
  };
}

/** Правило 1: проход — в окно ближайшей смены, иначе в сутки своего дня без смены, иначе никуда. */
function assignMoves(frames: DayFrame[], moves: readonly AttendanceMove[], timeZone: string): void {
  const byDate = new Map(frames.map((frame) => [frame.plan.date, frame]));
  const shiftFrames = frames.filter((frame) => frame.shift !== null);

  for (const raw of moves) {
    // Проход без направления — не вход, не выход и не переход: в расчёт не идёт.
    if (raw.from === null && raw.to === null) continue;
    const move: Move = { at: raw.at, ms: Date.parse(raw.at), from: raw.from, to: raw.to };

    let best: DayFrame | null = null;
    let bestDistance = Infinity;
    for (const frame of shiftFrames) {
      if (move.ms < frame.windowStart || move.ms >= frame.windowEnd) continue;
      const { start, end } = frame.shift!;
      const distance = move.ms < start ? start - move.ms : move.ms > end ? move.ms - end : 0;
      // Строго меньше: при равном расстоянии проход остаётся у более ранней смены.
      if (distance < bestDistance) {
        best = frame;
        bestDistance = distance;
      }
    }
    if (best) {
      best.moves.push(move);
      continue;
    }

    const own = byDate.get(zonedDateString(new Date(move.ms), timeZone));
    if (own && own.shift === null) own.moves.push(move);
  }
}

const isEntry = (move: Move) => move.from === null && move.to !== null;
const isExit = (move: Move) => move.from !== null && move.to === null;

/** Правила 3–6: первый вход, последний выход, отметки и сырое «пробыл» окна. */
function analyzeMoves(moves: readonly Move[], calculation: WorkCalculation) {
  const firstInMove = moves.find((move) => move.to !== null) ?? null;
  let lastExitIndex = -1;
  for (let i = moves.length - 1; i >= 0; i--) {
    if (isExit(moves[i]!)) {
      lastExitIndex = i;
      break;
    }
  }
  // Правило 4: после последнего выхода был проход внутрь (или выходов нет вовсе).
  const noExit = moves.slice(lastExitIndex + 1).some((move) => move.to !== null);
  const lastOutMove = !noExit && lastExitIndex >= 0 ? moves[lastExitIndex]! : null;
  // Правило 3; проходы есть, а входа нет (только выходы) — тоже вошёл мимо размеченных дверей.
  const noEntry = moves.length > 0 && (firstInMove === null || !isEntry(firstInMove));

  let anomalies = 0;
  let presentMs: number | null = null;
  if (calculation === 'intervals') {
    let openedAt: number | null = null;
    let total = 0;
    for (const move of moves) {
      if (isExit(move)) {
        if (openedAt === null) anomalies++;
        else {
          total += move.ms - openedAt;
          openedAt = null;
        }
      } else if (openedAt === null) {
        openedAt = move.ms;
      } else if (isEntry(move)) {
        // Вход при «уже внутри»: интервал продолжается. Переход внутри — норма.
        anomalies++;
      }
    }
    presentMs = firstInMove ? total : null;
  } else if (firstInMove && lastOutMove) {
    presentMs = lastOutMove.ms - firstInMove.ms;
  }

  return { firstInMove, lastOutMove, noExit, noEntry, anomalies, presentMs };
}

function computeDay(frame: DayFrame, input: AttendanceInput, today: string, now: number): AttendanceDay {
  const { plan, moves, shift } = frame;
  const { date, planned, rules } = plan;

  // Правило 11.1: будущее не считается.
  if (date > today) return futureDay(date);

  const absence = input.absences.find((candidate) => candidate.dateFrom <= date && date <= candidate.dateTo) ?? null;
  const windowOver = now >= frame.windowEnd;
  const hasMoves = moves.length > 0;
  const analysis = analyzeMoves(moves, rules?.calculation ?? 'firstLast');

  // Правило 12: сегодня, окно не кончилось, последний проход — внутрь.
  const insideNow = !windowOver && hasMoves && moves[moves.length - 1]!.to !== null;
  const noExit = analysis.noExit && !insideNow;
  const lastOut = insideNow ? null : analysis.lastOutMove;

  const breakMinutes = planned.kind === 'shift' || planned.kind === 'norm' ? planned.breakMinutes : 0;
  let workedMinutes: number | null = null;
  if (!noExit && !insideNow && analysis.presentMs !== null) {
    const present = Math.floor(analysis.presentMs / MINUTE_MS);
    // Правила 5–6: перерыв — только если пробыл не меньше 4 ч; отработано не меньше нуля.
    workedMinutes = present >= BREAK_DEDUCT_AFTER ? Math.max(0, present - breakMinutes) : present;
  }

  // Правило 9; решение заказчика — в день отсутствия нормы нет.
  const plannedMinutes = absence
    ? null
    : planned.kind === 'shift'
      ? planned.durationMinutes - planned.breakMinutes
      : planned.kind === 'norm'
        ? planned.normMinutes - planned.breakMinutes
        : null;

  // Правила 7–8: полные минуты, допуск не вычитается; у `norm` и без плана — 0.
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  if (shift && !absence) {
    if (analysis.firstInMove) {
      const late = Math.floor((analysis.firstInMove.ms - shift.start) / MINUTE_MS);
      if (late > (rules?.lateToleranceMinutes ?? 0)) lateMinutes = late;
    }
    if (lastOut) {
      const early = Math.floor((shift.end - lastOut.ms) / MINUTE_MS);
      if (early > (rules?.earlyToleranceMinutes ?? 0)) earlyLeaveMinutes = early;
    }
  }

  // Правило 10.
  const undertimeMinutes = workedMinutes !== null && plannedMinutes !== null ? Math.max(0, plannedMinutes - workedMinutes) : 0;
  const overtimeMinutes = workedMinutes !== null && plannedMinutes !== null ? Math.max(0, workedMinutes - plannedMinutes) : 0;

  // Правило 11.
  let status: AttendanceStatus;
  let workedOnDayOff = false;
  if (absence) status = 'absence';
  else if (planned.kind === 'shift' || planned.kind === 'norm') status = hasMoves ? 'worked' : windowOver ? 'absent' : 'pending';
  else if (planned.kind === 'holiday' || planned.kind === 'dayOff') {
    status = hasMoves ? 'worked' : planned.kind;
    workedOnDayOff = hasMoves;
  } else status = hasMoves ? 'worked' : 'noSchedule';

  return {
    date,
    status,
    absenceKind: absence?.kind ?? null,
    firstIn: analysis.firstInMove?.at ?? null,
    lastOut: lastOut?.at ?? null,
    workedMinutes,
    plannedMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    undertimeMinutes,
    overtimeMinutes,
    flags: {
      noExit,
      noEntry: analysis.noEntry,
      anomalies: analysis.anomalies,
      workedOnDayOff,
      workedDuringAbsence: absence !== null && hasMoves,
      insideNow,
    },
  };
}

function futureDay(date: string): AttendanceDay {
  return {
    date,
    status: 'future',
    absenceKind: null,
    firstIn: null,
    lastOut: null,
    workedMinutes: null,
    plannedMinutes: null,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
    undertimeMinutes: 0,
    overtimeMinutes: 0,
    flags: { noExit: false, noEntry: false, anomalies: 0, workedOnDayOff: false, workedDuringAbsence: false, insideNow: false },
  };
}

/** Итог по сотруднику за период — строка «Итого» табеля. */
export function summarizeAttendance(days: readonly AttendanceDay[]): AttendanceSummary {
  const absenceDays = Object.fromEntries(ABSENCE_KINDS.map((kind) => [kind, 0])) as Record<AbsenceKind, number>;
  let workedDays = 0;
  let workedMinutes = 0;
  let plannedMinutes = 0;
  let lateCount = 0;
  let lateMinutes = 0;
  let earlyLeaveCount = 0;
  let earlyLeaveMinutes = 0;
  let absentDays = 0;
  let undertimeMinutes = 0;
  let overtimeMinutes = 0;
  let noExitDays = 0;

  for (const day of days) {
    if (day.status === 'worked') workedDays++;
    if (day.status === 'absent') absentDays++;
    if (day.status === 'absence' && day.absenceKind) absenceDays[day.absenceKind]++;
    workedMinutes += day.workedMinutes ?? 0;
    plannedMinutes += day.plannedMinutes ?? 0;
    if (day.lateMinutes > 0) {
      lateCount++;
      lateMinutes += day.lateMinutes;
    }
    if (day.earlyLeaveMinutes > 0) {
      earlyLeaveCount++;
      earlyLeaveMinutes += day.earlyLeaveMinutes;
    }
    undertimeMinutes += day.undertimeMinutes;
    overtimeMinutes += day.overtimeMinutes;
    if (day.flags.noExit) noExitDays++;
  }

  return {
    workedDays,
    workedMinutes,
    plannedMinutes,
    lateCount,
    lateMinutes,
    earlyLeaveCount,
    earlyLeaveMinutes,
    absentDays,
    absenceDays,
    undertimeMinutes,
    overtimeMinutes,
    noExitDays,
  };
}
