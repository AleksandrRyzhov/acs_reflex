import { Injectable } from '@nestjs/common';
import type {
  ReportDeliveryFrequency,
  ReportDeliveryRunStatus,
  ReportDeliverySchedule,
  SaveReportDeliveryDto,
} from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/** Рассылка с набором, его владельцем, днями недели и получателями — для ответа API и запуска. */
const DELIVERY_INCLUDE = {
  preset: {
    select: {
      id: true,
      name: true,
      reportType: true,
      ownerUserId: true,
      owner: { select: { id: true, displayName: true } },
    },
  },
  weekdays: { select: { weekday: true } },
  recipients: { select: { recipient: { select: { id: true, name: true, channel: true, status: true } } } },
} satisfies Prisma.ReportDeliveryInclude;

export type ReportDeliveryRow = Prisma.ReportDeliveryGetPayload<{ include: typeof DELIVERY_INCLUDE }>;

/** Только то, что нужно планировщику, чтобы решить «пора ли» (шаг 166). */
const SCHEDULE_SELECT = {
  id: true,
  name: true,
  enabled: true,
  frequency: true,
  timeMinute: true,
  dayOfMonth: true,
  lastRunAt: true,
  updatedAt: true,
  weekdays: { select: { weekday: true } },
} satisfies Prisma.ReportDeliverySelect;

export type ReportDeliveryScheduleRow = Prisma.ReportDeliveryGetPayload<{ select: typeof SCHEDULE_SELECT }>;

/** Итог планового запуска. */
export interface ReportDeliveryRun {
  readonly at: Date;
  readonly status: ReportDeliveryRunStatus;
  readonly errorCode: string | null;
}

/** `report_deliveries` и таблицы дней недели и получателей (шаг 166). */
@Injectable()
export class ReportDeliveriesRepository {
  async findAll(db: PrismaLike): Promise<ReportDeliveryRow[]> {
    return db.reportDelivery.findMany({ include: DELIVERY_INCLUDE, orderBy: { name: 'asc' } });
  }

  async findById(db: PrismaLike, id: string): Promise<ReportDeliveryRow | null> {
    return db.reportDelivery.findUnique({ where: { id }, include: DELIVERY_INCLUDE });
  }

  async findSchedules(db: PrismaLike): Promise<ReportDeliveryScheduleRow[]> {
    return db.reportDelivery.findMany({ where: { enabled: true }, select: SCHEDULE_SELECT });
  }

  async create(db: PrismaLike, dto: SaveReportDeliveryDto): Promise<string> {
    const { id } = await db.reportDelivery.create({ data: columns(dto), select: { id: true } });
    await this.insertLinks(db, id, dto);
    return id;
  }

  /** Замена целиком: колонки — `UPDATE`, дни и получатели — удалить и вставить заново. */
  async replace(db: PrismaLike, id: string, dto: SaveReportDeliveryDto): Promise<void> {
    await db.reportDelivery.update({ where: { id }, data: columns(dto) });
    await db.reportDeliveryWeekday.deleteMany({ where: { deliveryId: id } });
    await db.reportDeliveryRecipient.deleteMany({ where: { deliveryId: id } });
    await this.insertLinks(db, id, dto);
  }

  async setEnabled(db: PrismaLike, id: string, enabled: boolean): Promise<void> {
    await db.reportDelivery.update({ where: { id }, data: { enabled } });
  }

  /** Дни и получатели уходят каскадом. */
  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.reportDelivery.delete({ where: { id } });
  }

  /**
   * Итог планового запуска — одним `UPDATE` без `updated_at`: это не изменение
   * рассылки оператором, а отметка о запуске; `updated_at` — начало действия
   * расписания для `dueRun` и в ответе API. Рассылку удалили во время запуска —
   * ноль строк, не ошибка.
   */
  async recordRun(db: PrismaLike, id: string, run: ReportDeliveryRun): Promise<void> {
    await db.$executeRaw`
      UPDATE report_deliveries
      SET last_run_at = ${run.at}, last_run_status = ${run.status}, last_error_code = ${run.errorCode}
      WHERE id = ${id}::uuid`;
  }

  private async insertLinks(db: PrismaLike, id: string, dto: SaveReportDeliveryDto): Promise<void> {
    if (dto.weekdays.length > 0) {
      await db.reportDeliveryWeekday.createMany({ data: dto.weekdays.map((weekday) => ({ deliveryId: id, weekday })) });
    }
    await db.reportDeliveryRecipient.createMany({
      data: dto.recipientIds.map((recipientId) => ({ deliveryId: id, recipientId })),
    });
  }
}

function columns(dto: SaveReportDeliveryDto) {
  return {
    name: dto.name,
    enabled: dto.enabled,
    presetId: dto.presetId,
    frequency: dto.frequency,
    timeMinute: dto.timeMinute,
    dayOfMonth: dto.dayOfMonth,
    format: dto.format,
  } satisfies Prisma.ReportDeliveryUncheckedCreateInput;
}

/**
 * Расписание строки для `nextRun`/`dueRun`: действует с последнего изменения
 * оператором (`updated_at`; отметка о запуске его не трогает) — плановый
 * момент до создания, изменения или включения не выполняется.
 */
export function deliverySchedule(row: ReportDeliveryScheduleRow | ReportDeliveryRow): ReportDeliverySchedule {
  return {
    frequency: row.frequency as ReportDeliveryFrequency,
    weekdays: row.weekdays.map(({ weekday }) => weekday),
    dayOfMonth: row.dayOfMonth,
    timeMinute: row.timeMinute,
    since: row.updatedAt,
  };
}
