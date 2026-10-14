import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type SaveWorkScheduleDto,
  type WorkCalculation,
  type WorkScheduleItem,
  type WorkScheduleKind,
  type WorkScheduleListItem,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { fromDbDate } from '../../common/time/date-only';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import { PersonasRepository } from '../personas/personas.repository';
import { WorkScheduleAssignmentsRepository } from './work-schedule-assignments.repository';
import { WorkSchedulesRepository, type WorkScheduleWithDays } from './work-schedules.repository';

/**
 * Справочник графиков работы (шаг 148, ADR-0031, п. 1). Устройства не
 * затрагивает: график нужен только отчётам рабочего времени.
 */
@Injectable()
export class WorkSchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: WorkSchedulesRepository,
    private readonly assignments: WorkScheduleAssignmentsRepository,
    private readonly personas: PersonasRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Список со счётчиками использования (шаг 151): по запросу группировки на
   * таблицу назначений, а не на каждый график. Сотрудники — только неудалённые;
   * запрет удаления (`throwIfInUse`) считает и удалённых.
   */
  async list(): Promise<WorkScheduleListItem[]> {
    const schedules = await this.repository.findAll(this.prisma);
    const departments = await this.assignments.countDepartmentsBySchedule(this.prisma);
    const personas = await this.personas.countActiveByWorkSchedule(this.prisma);
    return schedules.map((schedule) => ({
      ...toWorkScheduleItem(schedule),
      usage: { departments: departments.get(schedule.id) ?? 0, personas: personas.get(schedule.id) ?? 0 },
    }));
  }

  async get(id: string): Promise<WorkScheduleItem> {
    const schedule = await this.repository.findById(this.prisma, id);
    if (!schedule) throw new AppException('common.notFound');
    return toWorkScheduleItem(schedule);
  }

  async create(dto: SaveWorkScheduleDto, actor: User): Promise<WorkScheduleItem> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const schedule = await this.repository.create(tx, dto);

        await this.audit.write(tx, {
          type: 'workSchedule.created',
          actor,
          target: { workSchedule: { id: schedule.id } },
          params: { name: schedule.name },
        });

        return { result: schedule };
      }),
    );

    return this.get(created.id);
  }

  async update(id: string, dto: SaveWorkScheduleDto, actor: User): Promise<WorkScheduleItem> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    const current = toWorkScheduleItem(existing);
    if (isUnchanged(current, dto)) {
      // Без изменений — без записи в БД и без события: лишняя запись на SD-карту.
      return current;
    }

    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const updated = await this.repository.replace(tx, id, dto);

        await this.audit.write(tx, {
          type: 'workSchedule.updated',
          actor,
          target: { workSchedule: { id: updated.id } },
          params: { name: updated.name },
        });

        return { result: updated };
      }),
    );

    return this.get(id);
  }

  /**
   * Назначенный график не удаляется (шаг 150): FK `Restrict` из назначений.
   * Предварительная проверка даёт понятный ответ со счётчиками; перехват
   * `P2003` вокруг транзакции — тот же ответ, если назначение появилось
   * между проверкой и удалением.
   */
  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');
    await this.throwIfInUse(existing);

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.audit.write(tx, {
          type: 'workSchedule.deleted',
          actor,
          target: { workSchedule: { id: existing.id } },
          params: { name: existing.name },
        });

        await this.repository.deleteById(tx, id);

        return { result: undefined };
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        await this.throwIfInUse(existing, error);
      }
      throw error;
    }
  }

  private async throwIfInUse(schedule: WorkScheduleWithDays, cause?: unknown): Promise<void> {
    const usage = await this.assignments.countUsage(this.prisma, schedule.id);
    if (usage.departments === 0 && usage.personas === 0) return;
    throw new AppException(
      'workSchedule.inUse',
      { workScheduleId: schedule.id, name: schedule.name, ...usage },
      cause === undefined ? undefined : { cause },
    );
  }

  /**
   * Нарушение уникального имени — доменная ошибка. `fieldErrors.name`
   * дублирует сообщение: форма подсвечивает поле без своей обработки кода.
   */
  private async wrapUniqueViolation<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'workSchedule.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('workSchedule.nameTaken', { name }) }, cause: error },
        );
      }
      throw error;
    }
  }
}

function isUnchanged(current: WorkScheduleItem, dto: SaveWorkScheduleDto): boolean {
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...definition } = current;
  // Порядок ключей одинаковый: и DTO, и ответ дни сортируют по номеру.
  return JSON.stringify(definition) === JSON.stringify(normalize(dto));
}

function normalize(dto: SaveWorkScheduleDto): Omit<WorkScheduleItem, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    name: dto.name,
    kind: dto.kind,
    cycleLength: dto.cycleLength,
    cycleAnchor: dto.cycleAnchor,
    lateToleranceMinutes: dto.lateToleranceMinutes,
    earlyToleranceMinutes: dto.earlyToleranceMinutes,
    calculation: dto.calculation,
    respectHolidays: dto.respectHolidays,
    days: dto.days.map(toDay),
  };
}

function toDay(day: WorkScheduleItem['days'][number]): WorkScheduleItem['days'][number] {
  return {
    dayIndex: day.dayIndex,
    isWorking: day.isWorking,
    startMinute: day.startMinute,
    durationMinutes: day.durationMinutes,
    breakMinutes: day.breakMinutes,
  };
}

/** Строка БД → ответ API; он же — `WorkScheduleDefinition` для `planDay` (шаг 150). */
export function toWorkScheduleItem(schedule: WorkScheduleWithDays): WorkScheduleItem {
  return {
    name: schedule.name,
    // Значения ограничены CHECK в БД — приведение к литералам безопасно.
    kind: schedule.kind as WorkScheduleKind,
    cycleLength: schedule.cycleLength,
    cycleAnchor: fromDbDate(schedule.cycleAnchor),
    lateToleranceMinutes: schedule.lateToleranceMinutes,
    earlyToleranceMinutes: schedule.earlyToleranceMinutes,
    calculation: schedule.calculation as WorkCalculation,
    respectHolidays: schedule.respectHolidays,
    days: schedule.days.map(toDay),
    id: schedule.id,
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString(),
  };
}
