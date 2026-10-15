import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type ErrorParams,
  type SaveScheduleDto,
  type ScheduleDetail,
  type ScheduleListItem,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import {
  SchedulesRepository,
  type ScheduleIntervalInput,
  type ScheduleWithCounts,
  type ScheduleWithIntervals,
} from './schedules.repository';

@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: SchedulesRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(): Promise<ScheduleListItem[]> {
    const schedules = await this.repository.findAll(this.prisma);
    return schedules.map(toScheduleListItem);
  }

  async get(id: string): Promise<ScheduleDetail> {
    const schedule = await this.repository.findByIdWithIntervals(this.prisma, id);
    if (!schedule) throw new AppException('common.notFound');
    return toScheduleDetail(schedule);
  }

  async create(dto: SaveScheduleDto, actor: User): Promise<ScheduleDetail> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const schedule = await this.repository.create(tx, {
          name: dto.name,
          description: dto.description,
          intervals: dto.intervals,
        });

        await this.audit.write(tx, {
          type: 'schedule.created',
          actor,
          target: { schedule: { id: schedule.id, name: schedule.name } },
          params: { name: schedule.name },
        });

        return { result: schedule };
      }),
    );

    return this.get(created.id);
  }

  async update(id: string, dto: SaveScheduleDto, actor: User): Promise<ScheduleDetail> {
    const existing = await this.repository.findByIdWithIntervals(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    if (isUnchanged(existing, dto)) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      return toScheduleDetail(existing);
    }

    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const updated = await this.repository.replace(tx, id, {
          name: dto.name,
          description: dto.description,
          intervals: dto.intervals,
        });

        await this.audit.write(tx, {
          type: 'schedule.updated',
          actor,
          target: { schedule: { id: updated.id, name: updated.name } },
          params: { name: updated.name },
        });

        return { result: updated };
      }),
    );

    return this.get(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    await this.assertNotInUse(existing);

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Событие пишется до удаления: после delete строки schedule уже
        // нет, и вставка события со scheduleId упала бы на FK.
        await this.audit.write(tx, {
          type: 'schedule.deleted',
          actor,
          target: { schedule: { id: existing.id, name: existing.name } },
          params: { name: existing.name },
        });

        await this.repository.deleteById(tx, id);

        return { result: undefined };
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        // Расписание включили в группу или правило рассылки между проверкой и удалением —
        // перечитываем группы заново, иначе в сообщении останется
        // плейсхолдер {accessGroups} / {notificationRules} без значения.
        const fresh = await this.repository.findById(this.prisma, id);
        if (fresh) await this.assertNotInUse(fresh);
      }
      throw error;
    }
  }

  /**
   * Расписание держат строки групп доступа и «когда активно» правил рассылки
   * (шаг 163) — отказ называет и те, и другие; код — по тому, что нашлось.
   */
  private async assertNotInUse(schedule: ScheduleWithCounts): Promise<void> {
    const accessGroups = await this.repository.findAccessGroupsUsing(this.prisma, schedule.id);
    const rules = await this.repository.findNotificationRulesUsing(this.prisma, schedule.id);
    if (accessGroups.length === 0 && rules.length === 0) return;

    const params: ErrorParams = { name: schedule.name, scheduleId: schedule.id };
    if (accessGroups.length > 0) {
      params.accessGroups = accessGroups.map((group) => group.name).join(', ');
      params.accessGroupId = accessGroups[0]!.id;
    }
    if (rules.length > 0) {
      params.notificationRules = rules.map((rule) => rule.name).join(', ');
      params.notificationRuleId = rules[0]!.id;
    }
    const code =
      rules.length === 0
        ? 'schedule.inUse'
        : accessGroups.length === 0
          ? 'schedule.inUseByRules'
          : 'schedule.inUseByGroupsAndRules';
    throw new AppException(code, params);
  }

  /**
   * Переводит нарушение уникального индекса имени в доменную ошибку.
   * fieldErrors.name дублирует текст сообщения: форма подсвечивает
   * поле сама, без отдельной обработки этого кода на клиенте.
   */
  private async wrapUniqueViolation<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'schedule.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('schedule.nameTaken', { name }) }, cause: error },
        );
      }
      throw error;
    }
  }
}

function isUnchanged(existing: ScheduleWithIntervals, dto: SaveScheduleDto): boolean {
  if (existing.name !== dto.name) return false;
  if (existing.description !== dto.description) return false;
  return sameIntervals(existing.intervals, dto.intervals);
}

function sameIntervals(a: ScheduleIntervalInput[], b: ScheduleIntervalInput[]): boolean {
  if (a.length !== b.length) return false;
  const sortKey = (interval: ScheduleIntervalInput) =>
    `${interval.weekday}:${interval.startMinute}:${interval.endMinute}`;
  const sortedA = [...a].map(sortKey).sort();
  const sortedB = [...b].map(sortKey).sort();
  return sortedA.every((key, index) => key === sortedB[index]);
}

function toScheduleListItem(schedule: ScheduleWithCounts): ScheduleListItem {
  return {
    id: schedule.id,
    name: schedule.name,
    description: schedule.description,
    intervalCount: schedule.intervalCount,
    accessGroupCount: schedule.accessGroupCount,
    updatedAt: schedule.updatedAt.toISOString(),
  };
}

function toScheduleDetail(schedule: ScheduleWithIntervals): ScheduleDetail {
  return {
    id: schedule.id,
    name: schedule.name,
    description: schedule.description,
    intervals: schedule.intervals.map((interval) => ({
      weekday: interval.weekday,
      startMinute: interval.startMinute,
      endMinute: interval.endMinute,
    })),
    accessGroupCount: schedule.accessGroupCount,
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString(),
  };
}
