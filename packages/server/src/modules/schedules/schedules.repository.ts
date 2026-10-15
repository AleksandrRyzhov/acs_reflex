import { Injectable } from '@nestjs/common';
import { Prisma, type Schedule, type ScheduleInterval } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Расписание со счётчиками интервалов и групп доступа, в которых оно используется. */
export interface ScheduleWithCounts extends Schedule {
  intervalCount: number;
  accessGroupCount: number;
}

export interface ScheduleWithIntervals extends ScheduleWithCounts {
  intervals: ScheduleInterval[];
}

export interface ScheduleIntervalInput {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/**
 * Доступ к таблицам schedules/schedule_intervals.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `docs/PATTERNS.md`.
 */
@Injectable()
export class SchedulesRepository {
  async findAll(db: PrismaLike): Promise<ScheduleWithCounts[]> {
    const schedules = await db.schedule.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { intervals: true } } },
    });
    const counts = await countAccessGroups(db);
    return schedules.map((schedule) => toScheduleWithCounts(schedule, counts));
  }

  async findById(db: PrismaLike, id: string): Promise<ScheduleWithCounts | null> {
    const schedule = await db.schedule.findUnique({
      where: { id },
      include: { _count: { select: { intervals: true } } },
    });
    return schedule ? toScheduleWithCounts(schedule, await countAccessGroups(db, id)) : null;
  }

  async findByIdWithIntervals(db: PrismaLike, id: string): Promise<ScheduleWithIntervals | null> {
    const schedule = await db.schedule.findUnique({
      where: { id },
      include: {
        _count: { select: { intervals: true } },
        intervals: { orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }] },
      },
    });
    if (!schedule) return null;
    const { intervals, ...rest } = schedule;
    return { ...toScheduleWithCounts(rest, await countAccessGroups(db, id)), intervals };
  }

  async create(
    db: PrismaLike,
    data: { name: string; description: string | null; intervals: ScheduleIntervalInput[] },
  ): Promise<Schedule> {
    const schedule = await db.schedule.create({
      data: { name: data.name, description: data.description },
    });
    if (data.intervals.length > 0) {
      await db.scheduleInterval.createMany({
        data: withSlots(data.intervals).map((interval) => ({ ...interval, scheduleId: schedule.id })),
      });
    }
    return schedule;
  }

  /**
   * Полная замена: сначала `update` расписания (блокирует строку — второй
   * параллельный PUT ждёт коммита первого), затем `deleteMany` + `createMany`
   * интервалов. Нарушение порядка смешало бы интервалы двух параллельных
   * сохранений одного расписания — см. задание шага 51.
   */
  async replace(
    db: PrismaLike,
    id: string,
    data: { name: string; description: string | null; intervals: ScheduleIntervalInput[] },
  ): Promise<Schedule> {
    const schedule = await db.schedule.update({
      where: { id },
      data: { name: data.name, description: data.description },
    });
    await db.scheduleInterval.deleteMany({ where: { scheduleId: id } });
    if (data.intervals.length > 0) {
      await db.scheduleInterval.createMany({
        data: withSlots(data.intervals).map((interval) => ({ ...interval, scheduleId: id })),
      });
    }
    return schedule;
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.schedule.delete({ where: { id } });
  }

  /**
   * Группы доступа со строкой на это расписание — для сообщения об отказе в
   * удалении. Каждая группа один раз, хотя бы она брала расписание в нескольких зонах.
   */
  async findAccessGroupsUsing(db: PrismaLike, scheduleId: string): Promise<Array<{ id: string; name: string }>> {
    return db.accessGroup.findMany({
      where: { zones: { some: { scheduleId } } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Правила рассылки с этим расписанием в «когда активно» (шаг 163) — для того же отказа. */
  async findNotificationRulesUsing(
    db: PrismaLike,
    scheduleId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return db.notificationRule.findMany({
      where: { activeScheduleId: scheduleId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }
}

/**
 * Присваивает `slot` — номер интервала внутри (день недели), 1..n —
 * группировкой по дню и сортировкой по времени начала. Наружу в API
 * `slot` не выходит и не принимается: это деталь хранения.
 */
function withSlots(
  intervals: ScheduleIntervalInput[],
): Array<ScheduleIntervalInput & { slot: number }> {
  const byWeekday = new Map<number, ScheduleIntervalInput[]>();
  for (const interval of intervals) {
    const group = byWeekday.get(interval.weekday) ?? [];
    group.push(interval);
    byWeekday.set(interval.weekday, group);
  }

  const result: Array<ScheduleIntervalInput & { slot: number }> = [];
  for (const group of byWeekday.values()) {
    const sorted = [...group].sort((a, b) => a.startMinute - b.startMinute);
    sorted.forEach((interval, index) => result.push({ ...interval, slot: index + 1 }));
  }
  return result;
}

/**
 * Число групп, взявших расписание, — различных: группа может взять одно
 * расписание в нескольких зонах, и `_count` связи посчитал бы её трижды.
 * Одним запросом на список; `scheduleId` — только для одного.
 */
async function countAccessGroups(db: PrismaLike, scheduleId?: string): Promise<Map<string, number>> {
  const where = scheduleId === undefined ? Prisma.empty : Prisma.sql`WHERE z.schedule_id = ${scheduleId}::uuid`;
  const rows = await db.$queryRaw<Array<{ schedule_id: string; count: number }>>`
    SELECT z.schedule_id, count(DISTINCT z.access_group_id)::int AS count
    FROM access_group_zones z ${where}
    GROUP BY z.schedule_id`;
  return new Map(rows.map((row) => [row.schedule_id, row.count]));
}

function toScheduleWithCounts(
  schedule: Schedule & { _count: { intervals: number } },
  accessGroupCounts: ReadonlyMap<string, number>,
): ScheduleWithCounts {
  const { _count, ...rest } = schedule;
  return { ...rest, intervalCount: _count.intervals, accessGroupCount: accessGroupCounts.get(schedule.id) ?? 0 };
}
