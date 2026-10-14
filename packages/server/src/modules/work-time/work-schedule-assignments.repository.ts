import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { fromDbDate, toDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';

/** Строка назначения с именем графика — история и «что действует сегодня». */
export interface AssignmentRow {
  readonly validFrom: string;
  readonly workScheduleId: string | null;
  readonly workScheduleName: string | null;
}

/** Строки назначений по владельцу (сотруднику или подразделению). */
export type AssignmentRowsByOwner = Map<string, AssignmentRow[]>;

const withScheduleName = { workSchedule: { select: { name: true } } } as const;

/** Только строки, вступившие не позже `upTo` (если задано). */
function upToFilter(upTo: string | undefined) {
  return upTo === undefined ? {} : { validFrom: { lte: toDbDate(upTo) } };
}

/**
 * Доступ к таблицам department_work_schedules и persona_work_schedules
 * (шаг 150). Одна строка на дату — первичный ключ `(владелец, valid_from)`.
 * Методы принимают `PrismaLike` первым параметром: границу транзакции задаёт сервис.
 *
 * Строки мягко удалённых сотрудников здесь не отфильтрованы: это история
 * табеля. Кого показывать — решает вызывающий через `PersonasRepository`.
 */
@Injectable()
export class WorkScheduleAssignmentsRepository {
  /** Строки подразделений пачкой — история одного или цепочки вверх по дереву. Одним запросом. */
  async findDepartmentRows(db: PrismaLike, departmentIds: readonly string[], upTo?: string): Promise<AssignmentRowsByOwner> {
    if (departmentIds.length === 0) return new Map();
    const rows = await db.departmentWorkSchedule.findMany({
      where: { departmentId: { in: [...new Set(departmentIds)] }, ...upToFilter(upTo) },
      include: withScheduleName,
      orderBy: { validFrom: 'desc' },
    });
    return groupByOwner(rows.map((row) => ({ ...row, ownerId: row.departmentId })));
  }

  /** То же для сотрудников. */
  async findPersonaRows(db: PrismaLike, personaIds: readonly string[], upTo?: string): Promise<AssignmentRowsByOwner> {
    if (personaIds.length === 0) return new Map();
    const rows = await db.personaWorkSchedule.findMany({
      where: { personaId: { in: [...new Set(personaIds)] }, ...upToFilter(upTo) },
      include: withScheduleName,
      orderBy: { validFrom: 'desc' },
    });
    return groupByOwner(rows.map((row) => ({ ...row, ownerId: row.personaId })));
  }

  /** Вставка или замена строки на дату — одной командой: два параллельных PUT не дадут P2002. */
  async upsertDepartment(db: PrismaLike, departmentId: string, validFrom: string, workScheduleId: string): Promise<void> {
    const key = { departmentId, validFrom: toDbDate(validFrom) };
    await db.departmentWorkSchedule.upsert({
      where: { departmentId_validFrom: key },
      create: { ...key, workScheduleId },
      update: { workScheduleId },
    });
  }

  async upsertPersona(db: PrismaLike, personaId: string, validFrom: string, workScheduleId: string | null): Promise<void> {
    const key = { personaId, validFrom: toDbDate(validFrom) };
    await db.personaWorkSchedule.upsert({
      where: { personaId_validFrom: key },
      create: { ...key, workScheduleId },
      update: { workScheduleId },
    });
  }

  /** `false` — строки уже нет (её удалил параллельный запрос). */
  async deleteDepartment(db: PrismaLike, departmentId: string, validFrom: string): Promise<boolean> {
    const deleted = await db.departmentWorkSchedule.deleteMany({ where: { departmentId, validFrom: toDbDate(validFrom) } });
    return deleted.count > 0;
  }

  async deletePersona(db: PrismaLike, personaId: string, validFrom: string): Promise<boolean> {
    const deleted = await db.personaWorkSchedule.deleteMany({ where: { personaId, validFrom: toDbDate(validFrom) } });
    return deleted.count > 0;
  }

  /**
   * Сколько подразделений и сотрудников ссылаются на график — в любой строке
   * истории (FK `Restrict` не различает прошлое и будущее). Сотрудники — в том
   * числе мягко удалённые: их строки тоже держат график.
   */
  async countUsage(db: PrismaLike, workScheduleId: string): Promise<{ departments: number; personas: number }> {
    // По очереди, не Promise.all: в транзакции у клиента одно соединение.
    const departments = await db.departmentWorkSchedule.groupBy({ by: ['departmentId'], where: { workScheduleId } });
    const personas = await db.personaWorkSchedule.groupBy({ by: ['personaId'], where: { workScheduleId } });
    return { departments: departments.length, personas: personas.length };
  }

  /**
   * Число подразделений по графикам — список графиков (шаг 151), одним
   * запросом на все графики. Любая строка истории, как у `countUsage`.
   * Графика без подразделений в карте нет.
   */
  async countDepartmentsBySchedule(db: PrismaLike): Promise<Map<string, number>> {
    const rows = await db.$queryRaw<Array<{ work_schedule_id: string; count: number }>>`
      SELECT work_schedule_id, count(DISTINCT department_id)::int AS count
      FROM department_work_schedules GROUP BY work_schedule_id`;
    return new Map(rows.map((row) => [row.work_schedule_id, row.count]));
  }
}

type RowWithName = {
  ownerId: string;
  validFrom: Date;
  workScheduleId: string | null;
  workSchedule: Prisma.WorkScheduleGetPayload<{ select: { name: true } }> | null;
};

function groupByOwner(rows: readonly RowWithName[]): AssignmentRowsByOwner {
  const byOwner: AssignmentRowsByOwner = new Map();
  for (const row of rows) {
    const list = byOwner.get(row.ownerId) ?? [];
    list.push({
      validFrom: fromDbDate(row.validFrom)!,
      workScheduleId: row.workScheduleId,
      workScheduleName: row.workSchedule?.name ?? null,
    });
    byOwner.set(row.ownerId, list);
  }
  return byOwner;
}
