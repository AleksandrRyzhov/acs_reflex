import { Injectable } from '@nestjs/common';
import type { Schedule, ScheduleInterval } from '../../../generated/prisma/client';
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
      include: { _count: { select: { intervals: true, accessGroupItems: true } } },
    });
    return schedules.map(toScheduleWithCounts);
  }

  async findById(db: PrismaLike, id: string): Promise<ScheduleWithCounts | null> {
    const schedule = await db.schedule.findUnique({
      where: { id },
      include: { _count: { select: { intervals: true, accessGroupItems: true } } },
    });
    return schedule ? toScheduleWithCounts(schedule) : null;
  }

  async findByIdWithIntervals(db: PrismaLike, id: string): Promise<ScheduleWithIntervals | null> {
    const schedule = await db.schedule.findUnique({
      where: { id },
      include: {
        _count: { select: { intervals: true, accessGroupItems: true } },
        intervals: { orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }] },
      },
    });
    if (!schedule) return null;
    const { intervals, ...rest } = schedule;
    return { ...toScheduleWithCounts(rest), intervals };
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

  /** Группы доступа, использующие расписание — для сообщения об отказе в удалении. */
  async findAccessGroupsUsing(db: PrismaLike, scheduleId: string): Promise<Array<{ id: string; name: string }>> {
    const items = await db.accessGroupItem.findMany({
      where: { scheduleId },
      select: { accessGroup: { select: { id: true, name: true } } },
    });
    return items.map((item) => item.accessGroup);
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

function toScheduleWithCounts(
  schedule: Schedule & { _count: { intervals: number; accessGroupItems: number } },
): ScheduleWithCounts {
  const { _count, ...rest } = schedule;
  return { ...rest, intervalCount: _count.intervals, accessGroupCount: _count.accessGroupItems };
}
