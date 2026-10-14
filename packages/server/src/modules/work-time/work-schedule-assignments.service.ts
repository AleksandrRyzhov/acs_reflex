import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  dateOnlyToDots,
  firstOpenAssignmentDate,
  formatErrorMessage,
  isAssignmentPending,
  localDateString,
  personaFullName,
  scheduleOnDate,
  WORK_TIME_MESSAGES,
  type EffectiveWorkSchedule,
  type SaveDepartmentWorkScheduleDto,
  type SavePersonaWorkScheduleDto,
  type WorkScheduleAssignments,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { isForeignKeyViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import type { PrismaLike, TransactionClient } from '../../database/transaction.types';
import { AuditWriter, type AuditTarget } from '../audit/audit.writer';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PersonasRepository } from '../personas/personas.repository';
import { departmentChain } from './department-chain';
import { WorkScheduleAssignmentsRepository, type AssignmentRow } from './work-schedule-assignments.repository';
import { WorkSchedulesRepository } from './work-schedules.repository';

/** Кому назначают: подразделение или сотрудник. */
type Owner =
  | { readonly kind: 'department'; readonly id: string; readonly name: string }
  | { readonly kind: 'persona'; readonly id: string; readonly fio: string; readonly departmentId: string };

/**
 * Назначение графиков работы подразделениям и сотрудникам с даты (шаг 150,
 * ADR-0031, п. 4). Новое назначение — строка с `valid_from` не раньше
 * первого числа текущего месяца: закрытые месяцы табеля не переписываются.
 * Удалить можно только строку, которая ещё не вступила.
 *
 * Устройства не затрагивает: в `SYNC_RULES` события — `none`.
 */
@Injectable()
export class WorkScheduleAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: WorkScheduleAssignmentsRepository,
    private readonly workSchedules: WorkSchedulesRepository,
    private readonly departments: DepartmentsRepository,
    private readonly personas: PersonasRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async getForDepartment(id: string): Promise<WorkScheduleAssignments> {
    return this.load(await this.departmentOwner(id));
  }

  async getForPersona(id: string): Promise<WorkScheduleAssignments> {
    return this.load(await this.personaOwner(id));
  }

  async saveForDepartment(id: string, dto: SaveDepartmentWorkScheduleDto, actor: User): Promise<WorkScheduleAssignments> {
    throwIfClosedMonth(dto.validFrom);
    return this.save(await this.departmentOwner(id), dto.validFrom, dto.workScheduleId, actor);
  }

  async saveForPersona(id: string, dto: SavePersonaWorkScheduleDto, actor: User): Promise<WorkScheduleAssignments> {
    throwIfClosedMonth(dto.validFrom);
    return this.save(await this.personaOwner(id), dto.validFrom, dto.workScheduleId, actor);
  }

  async removeForDepartment(id: string, validFrom: string, actor: User): Promise<WorkScheduleAssignments> {
    return this.remove(await this.departmentOwner(id), validFrom, actor);
  }

  async removeForPersona(id: string, validFrom: string, actor: User): Promise<WorkScheduleAssignments> {
    return this.remove(await this.personaOwner(id), validFrom, actor);
  }

  private async save(
    owner: Owner,
    validFrom: string,
    workScheduleId: string | null,
    actor: User,
  ): Promise<WorkScheduleAssignments> {
    const schedule = workScheduleId === null ? null : await this.workSchedules.findById(this.prisma, workScheduleId);
    if (workScheduleId !== null && !schedule) throw scheduleNotFound(workScheduleId);

    const existing = (await this.ownRows(this.prisma, owner)).find((row) => row.validFrom === validFrom);
    if (existing && existing.workScheduleId === workScheduleId) {
      // Без изменений — без записи в БД и без события: лишняя запись на SD-карту.
      return this.load(owner);
    }

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.lockOwner(tx, owner);
        if (owner.kind === 'department') {
          await this.repository.upsertDepartment(tx, owner.id, validFrom, workScheduleId!);
        } else {
          await this.repository.upsertPersona(tx, owner.id, validFrom, workScheduleId);
        }

        await this.audit.write(tx, {
          type: 'workScheduleAssignment.saved',
          actor,
          target: auditTarget(owner, workScheduleId),
          params: auditParams(owner, validFrom, schedule?.name ?? null),
        });

        return { result: undefined };
      });
    } catch (error) {
      // График удалили между проверкой и записью (подразделение — тоже FK, но
      // его удаление с назначениями каскадное: тогда — «не найдено»).
      if (isForeignKeyViolation(error)) {
        if (workScheduleId !== null && !(await this.workSchedules.findById(this.prisma, workScheduleId))) {
          throw scheduleNotFound(workScheduleId);
        }
        throw new AppException('common.notFound', {}, { cause: error });
      }
      throw error;
    }

    return this.load(owner);
  }

  private async remove(owner: Owner, validFrom: string, actor: User): Promise<WorkScheduleAssignments> {
    const existing = (await this.ownRows(this.prisma, owner)).find((row) => row.validFrom === validFrom);
    if (!existing) throw new AppException('common.notFound');
    if (!isAssignmentPending(validFrom, today())) {
      throw new AppException('workScheduleAssignment.alreadyActive', { validFrom: dateOnlyToDots(validFrom) });
    }

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.lockOwner(tx, owner);
      const deleted =
        owner.kind === 'department'
          ? await this.repository.deleteDepartment(tx, owner.id, validFrom)
          : await this.repository.deletePersona(tx, owner.id, validFrom);
      if (!deleted) throw new AppException('common.notFound');

      await this.audit.write(tx, {
        type: 'workScheduleAssignment.deleted',
        actor,
        target: auditTarget(owner, existing.workScheduleId),
        params: auditParams(owner, validFrom, existing.workScheduleName),
      });

      return { result: undefined };
    });

    return this.load(owner);
  }

  /**
   * Сотрудника — блокировка строки до конца транзакции: мягкое удаление,
   * начатое параллельно, дождётся назначения или назначение увидит удаление
   * (тогда 404). Подразделение не блокируется: его удаление уносит строки
   * каскадом, а вставка к удалённому — нарушение FK → 404.
   */
  private async lockOwner(tx: TransactionClient, owner: Owner): Promise<void> {
    if (owner.kind === 'persona' && !(await this.personas.lockById(tx, owner.id))) {
      throw new AppException('persona.notFound', { personaId: owner.id });
    }
  }

  private async departmentOwner(id: string): Promise<Owner> {
    const department = await this.departments.findById(this.prisma, id);
    if (!department) throw new AppException('common.notFound');
    return { kind: 'department', id, name: department.name };
  }

  /** Активный сотрудник; мягко удалённый — 404, как у его карточки. */
  private async personaOwner(id: string): Promise<Owner> {
    const persona = await this.personas.findActiveNameAndDepartment(this.prisma, id);
    if (!persona) throw new AppException('persona.notFound', { personaId: id });
    return { kind: 'persona', id, fio: personaFullName(persona), departmentId: persona.departmentId };
  }

  private async ownRows(db: PrismaLike, owner: Owner): Promise<AssignmentRow[]> {
    const rows =
      owner.kind === 'department'
        ? await this.repository.findDepartmentRows(db, [owner.id])
        : await this.repository.findPersonaRows(db, [owner.id]);
    return rows.get(owner.id) ?? [];
  }

  /**
   * История своих строк и что действует сегодня. Цепочка подразделений — из
   * всего дерева одним запросом, строки цепочки — вторым.
   */
  private async load(owner: Owner): Promise<WorkScheduleAssignments> {
    const departments = await this.departments.findAll(this.prisma);
    const parents = new Map(departments.map((department) => [department.id, department.parentId]));
    const names = new Map(departments.map((department) => [department.id, department.name]));

    const chain = departmentChain(parents, owner.kind === 'department' ? owner.id : owner.departmentId);
    const date = today();
    const chainRows = await this.repository.findDepartmentRows(this.prisma, chain, date);
    const history = await this.ownRows(this.prisma, owner);
    const personaRows = owner.kind === 'persona' ? history : [];

    const chainAssignments = chain.map((id) => chainRows.get(id) ?? []);
    const found = scheduleOnDate(date, personaRows, chainAssignments);

    let effective: EffectiveWorkSchedule;
    if (found.source === 'none') {
      effective = { workScheduleId: null, name: null, source: 'none' };
    } else {
      const rows = found.source === 'persona' ? personaRows : chainAssignments[found.departmentIndex!]!;
      const name = rows.find((row) => row.workScheduleId === found.workScheduleId)?.workScheduleName ?? null;
      effective =
        found.source === 'persona'
          ? { workScheduleId: found.workScheduleId, name, source: 'persona' }
          : {
              workScheduleId: found.workScheduleId,
              name,
              source: 'department',
              departmentId: chain[found.departmentIndex!]!,
              departmentName: names.get(chain[found.departmentIndex!]!)!,
            };
    }

    return { history, effective };
  }
}

/** «Сегодня» — местная дата сервера, не `CURRENT_DATE` БД. */
function today(): string {
  return localDateString(new Date());
}

/** `validFrom` раньше первого числа текущего месяца — месяц закрыт (ADR-0031, п. 4). */
function throwIfClosedMonth(validFrom: string): void {
  const minDate = firstOpenAssignmentDate(today());
  if (validFrom >= minDate) return;
  const params = { validFrom: dateOnlyToDots(validFrom), minDate: dateOnlyToDots(minDate) };
  throw new AppException('workScheduleAssignment.closedMonth', params, {
    fieldErrors: { validFrom: formatErrorMessage('workScheduleAssignment.closedMonth', params) },
  });
}

function scheduleNotFound(workScheduleId: string): AppException {
  return new AppException(
    'workScheduleAssignment.scheduleNotFound',
    { workScheduleId },
    { fieldErrors: { workScheduleId: formatErrorMessage('workScheduleAssignment.scheduleNotFound', { workScheduleId }) } },
  );
}

/** Сотрудник — запись видна в журнале по нему; подразделение — по нему. График — ссылкой (`entityId`). */
function auditTarget(owner: Owner, workScheduleId: string | null): AuditTarget {
  const workSchedule = workScheduleId === null ? {} : { workSchedule: { id: workScheduleId } };
  return owner.kind === 'department'
    ? { department: { id: owner.id, name: owner.name }, ...workSchedule }
    : { persona: { id: owner.id, fio: owner.fio }, ...workSchedule };
}

/** ФИО — именительный падеж: «Иванов Иван: с 01.11.2026 — график «Сутки через трое»». */
function auditParams(owner: Owner, validFrom: string, scheduleName: string | null) {
  const messages = WORK_TIME_MESSAGES.assignment;
  return {
    subject: owner.kind === 'department' ? messages.departmentSubject(owner.name) : owner.fio,
    validFrom: dateOnlyToDots(validFrom),
    name: scheduleName === null ? messages.asDepartment : messages.schedule(scheduleName),
  };
}
