import { Injectable } from '@nestjs/common';
import type { SaveWorkScheduleDto } from '@reflex/shared';
import type { WorkSchedule, WorkScheduleDay } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';

export type WorkScheduleWithDays = WorkSchedule & { days: WorkScheduleDay[] };

const WITH_DAYS = { days: { orderBy: { dayIndex: 'asc' } } } as const;

/**
 * Доступ к таблицам work_schedules/work_schedule_days.
 *
 * Методы принимают `PrismaLike` первым параметром: границу транзакции
 * задаёт сервис — см. «Транзакции и аудит» в `docs/PATTERNS.md`.
 */
@Injectable()
export class WorkSchedulesRepository {
  async findAll(db: PrismaLike): Promise<WorkScheduleWithDays[]> {
    return db.workSchedule.findMany({ orderBy: { name: 'asc' }, include: WITH_DAYS });
  }

  async findById(db: PrismaLike, id: string): Promise<WorkScheduleWithDays | null> {
    return db.workSchedule.findUnique({ where: { id }, include: WITH_DAYS });
  }

  /** Графики пачкой — расчёт смен на период (шаг 150), одним запросом. */
  async findByIds(db: PrismaLike, ids: readonly string[]): Promise<WorkScheduleWithDays[]> {
    if (ids.length === 0) return [];
    return db.workSchedule.findMany({ where: { id: { in: [...new Set(ids)] } }, include: WITH_DAYS });
  }

  async create(db: PrismaLike, dto: SaveWorkScheduleDto): Promise<WorkSchedule> {
    const schedule = await db.workSchedule.create({ data: scheduleColumns(dto) });
    await createDays(db, schedule.id, dto);
    return schedule;
  }

  /**
   * Полная замена: сначала `update` графика (блокирует строку — второй
   * параллельный PUT ждёт коммита первого), затем `deleteMany` + `createMany`
   * дней. В обратном порядке дни двух параллельных сохранений смешались бы.
   */
  async replace(db: PrismaLike, id: string, dto: SaveWorkScheduleDto): Promise<WorkSchedule> {
    const schedule = await db.workSchedule.update({ where: { id }, data: scheduleColumns(dto) });
    await db.workScheduleDay.deleteMany({ where: { workScheduleId: id } });
    await createDays(db, id, dto);
    return schedule;
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.workSchedule.delete({ where: { id } });
  }
}

function scheduleColumns(dto: SaveWorkScheduleDto) {
  return {
    name: dto.name,
    kind: dto.kind,
    cycleLength: dto.cycleLength,
    cycleAnchor: toDbDate(dto.cycleAnchor),
    lateToleranceMinutes: dto.lateToleranceMinutes,
    earlyToleranceMinutes: dto.earlyToleranceMinutes,
    calculation: dto.calculation,
    respectHolidays: dto.respectHolidays,
  };
}

/** Дни — одной командой `createMany`, а не по строке: до 28 строк за запрос. */
async function createDays(db: PrismaLike, workScheduleId: string, dto: SaveWorkScheduleDto): Promise<void> {
  if (dto.days.length === 0) return;
  await db.workScheduleDay.createMany({
    data: dto.days.map((day) => ({ ...day, workScheduleId })),
  });
}
