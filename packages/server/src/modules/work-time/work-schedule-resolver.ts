import { Injectable } from '@nestjs/common';
import {
  datesBetween,
  planDay,
  scheduleOnDate,
  type DatedAssignment,
  type HolidayInfo,
  type HolidayKind,
  type PlannedDay,
  type WorkScheduleDefinition,
} from '@reflex/shared';
import { fromDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PersonasRepository } from '../personas/personas.repository';
import { departmentChain } from './department-chain';
import { HolidaysRepository } from './holidays.repository';
import { WorkScheduleAssignmentsRepository } from './work-schedule-assignments.repository';
import { toWorkScheduleItem } from './work-schedules.service';
import { WorkSchedulesRepository } from './work-schedules.repository';

/** День сотрудника: какой график действует и что он планирует (с праздником). */
export interface ResolvedDay {
  readonly date: string;
  readonly workScheduleId: string | null;
  readonly planned: PlannedDay | { readonly kind: 'noSchedule' };
}

const NO_SCHEDULE = { kind: 'noSchedule' } as const;

/**
 * Смены сотрудников на период (шаг 150) — вход табеля и отчёта об опозданиях
 * (шаги 153–156).
 *
 * Загрузка — фиксированным числом запросов, не на сотрудника: сотрудники
 * (текущее подразделение), дерево подразделений целиком, строки назначений
 * сотрудников, строки подразделений их цепочек, графики с днями, праздники
 * периода — шесть запросов на любое число людей. Дальше — в памяти:
 * `scheduleOnDate` → `planDay`.
 */
@Injectable()
export class WorkScheduleResolver {
  constructor(
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly assignments: WorkScheduleAssignmentsRepository,
    private readonly workSchedules: WorkSchedulesRepository,
    private readonly holidays: HolidaysRepository,
  ) {}

  /**
   * For each persona and each date of [from, to] — the schedule definition (or null) with holidays.
   *
   * Сотрудник, которого нет вовсе, в результат не попадает; мягко удалённый —
   * попадает: отчёт за прошлый период показывает и уволенного. Подразделение
   * на прошлую дату не хранится — берётся текущее (ADR-0031, «Последствия»).
   */
  async resolve(
    db: PrismaLike,
    personaIds: readonly string[],
    from: string,
    to: string,
  ): Promise<Map<string, readonly ResolvedDay[]>> {
    const result = new Map<string, readonly ResolvedDay[]>();
    if (personaIds.length === 0 || from > to) return result;

    const personaDepartments = await this.personas.findDepartmentIdsByIdsIncludingDeleted(db, personaIds);
    const tree = await this.departments.findAll(db);
    const parents = new Map(tree.map((department) => [department.id, department.parentId]));

    const chains = new Map<string, string[]>();
    for (const departmentId of new Set(personaDepartments.values())) {
      chains.set(departmentId, departmentChain(parents, departmentId));
    }

    // Строки позже конца периода не действуют ни на один его день.
    const personaRows = await this.assignments.findPersonaRows(db, [...personaDepartments.keys()], to);
    const departmentRows = await this.assignments.findDepartmentRows(db, [...new Set([...chains.values()].flat())], to);

    const scheduleIds = new Set<string>();
    for (const rows of [...personaRows.values(), ...departmentRows.values()]) {
      for (const row of rows) if (row.workScheduleId) scheduleIds.add(row.workScheduleId);
    }
    const schedules = new Map<string, WorkScheduleDefinition>(
      (await this.workSchedules.findByIds(db, [...scheduleIds])).map((schedule) => [schedule.id, toWorkScheduleItem(schedule)]),
    );

    const holidays = new Map<string, HolidayInfo>();
    for (const holiday of await this.holidays.findBetween(db, from, to)) {
      const date = fromDbDate(holiday.date)!;
      // Значения ограничены CHECK в БД — приведение к литералу безопасно.
      holidays.set(date, { date, kind: holiday.kind as HolidayKind, replacesWeekday: holiday.replacesWeekday });
    }

    const dates = datesBetween(from, to);
    // У многих сотрудников один график: план дня считается один раз на пару «график + дата».
    const plans = new Map<string, PlannedDay>();
    const planOf = (scheduleId: string, date: string): PlannedDay => {
      const key = `${scheduleId}|${date}`;
      let planned = plans.get(key);
      if (!planned) {
        planned = planDay(schedules.get(scheduleId)!, date, holidays.get(date) ?? null);
        plans.set(key, planned);
      }
      return planned;
    };

    for (const [personaId, departmentId] of personaDepartments) {
      const own: readonly DatedAssignment[] = personaRows.get(personaId) ?? [];
      const chain = (chains.get(departmentId) ?? []).map((id) => departmentRows.get(id) ?? []);
      result.set(
        personaId,
        dates.map((date) => {
          const { workScheduleId } = scheduleOnDate(date, own, chain);
          return {
            date,
            workScheduleId,
            planned: workScheduleId === null ? NO_SCHEDULE : planOf(workScheduleId, date),
          };
        }),
      );
    }
    return result;
  }
}
