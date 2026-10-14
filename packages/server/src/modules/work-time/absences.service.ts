import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  dateOnlyToDots,
  personaFullName,
  WORK_TIME_MESSAGES,
  type AbsenceItem,
  type AbsenceKind,
  type AbsenceListQueryDto,
  type SaveAbsenceDto,
} from '@reflex/shared';
import type { Absence, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { fromDbDate } from '../../common/time/date-only';
import { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { AuditWriter } from '../audit/audit.writer';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PersonasRepository } from '../personas/personas.repository';
import { AbsencesRepository, type AbsenceWithPersona } from './absences.repository';

/**
 * Отсутствия сотрудников (шаг 149, ADR-0031, п. 5). Пересечение у одного
 * сотрудника запрещено без гонок: транзакция сначала блокирует строку
 * сотрудника (`FOR UPDATE`), потом ищет пересечения — второй оператор ждёт
 * блокировку и видит первое отсутствие.
 */
@Injectable()
export class AbsencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: AbsencesRepository,
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(query: AbsenceListQueryDto): Promise<AbsenceItem[]> {
    const departmentIds =
      query.departments && query.includeNested
        ? await this.departments.findSubtreeIdsMany(this.prisma, query.departments)
        : query.departments;
    const rows = await this.repository.findMany(this.prisma, {
      from: query.from,
      to: query.to,
      personaIds: query.personas,
      departmentIds,
    });
    return rows.map(toAbsenceItem);
  }

  async create(dto: SaveAbsenceDto, actor: User): Promise<AbsenceItem> {
    const created = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const fio = await this.lockPersona(tx, dto.personaId);
      await this.throwIfOverlaps(tx, dto);

      const absence = await this.repository.create(tx, dto);
      await this.audit.write(tx, {
        type: 'absence.created',
        actor,
        target: { persona: { id: dto.personaId, fio }, absence: { id: absence.id } },
        params: auditParams(fio, absence),
      });

      return { result: absence };
    });

    return this.get(created.id);
  }

  /** Даты, вид, примечание; сотрудника сменить нельзя — 400. */
  async update(id: string, dto: SaveAbsenceDto, actor: User): Promise<AbsenceItem> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');
    if (existing.personaId !== dto.personaId) {
      throw new AppException('absence.personaChanged', { absenceId: id, personaId: existing.personaId });
    }
    if (isUnchanged(existing, dto)) {
      // Без изменений — без записи в БД и без события: лишняя запись на SD-карту.
      return toAbsenceItem(existing);
    }

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const fio = await this.lockPersona(tx, dto.personaId);
      // Под блокировкой — заново: запись могли удалить, пока ждали.
      if (!(await this.repository.findById(tx, id))) throw new AppException('common.notFound');
      await this.throwIfOverlaps(tx, dto, id);

      const absence = await this.repository.update(tx, id, dto);
      await this.audit.write(tx, {
        type: 'absence.updated',
        actor,
        target: { persona: { id: dto.personaId, fio }, absence: { id } },
        params: auditParams(fio, absence),
      });

      return { result: undefined };
    });

    return this.get(id);
  }

  /** Удалить можно и отсутствие удалённого сотрудника — история правится, новые записи — нет. */
  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Та же очередь, что у изменения: иначе удаление проскочило бы между его проверкой и записью.
      await this.personas.lockById(tx, existing.personaId);
      if (!(await this.repository.deleteById(tx, id))) throw new AppException('common.notFound');

      const fio = personaFullName(existing.persona);
      await this.audit.write(tx, {
        type: 'absence.deleted',
        actor,
        target: { persona: { id: existing.personaId, fio }, absence: { id } },
        params: auditParams(fio, existing),
      });

      return { result: undefined };
    });
  }

  private async get(id: string): Promise<AbsenceItem> {
    const absence = await this.repository.findById(this.prisma, id);
    if (!absence) throw new AppException('common.notFound');
    return toAbsenceItem(absence);
  }

  /**
   * Блокирует строку активного сотрудника до конца транзакции и возвращает
   * его ФИО. Удалён или нет — `persona.notFound`: удалённому новые
   * отсутствия не создаются.
   */
  private async lockPersona(tx: TransactionClient, personaId: string): Promise<string> {
    const persona = (await this.personas.lockById(tx, personaId))
      ? (await this.personas.findNamesByIdsIncludingDeleted(tx, [personaId])).get(personaId)
      : undefined;
    if (!persona) throw new AppException('persona.notFound', { personaId });
    return personaFullName(persona);
  }

  private async throwIfOverlaps(tx: TransactionClient, dto: SaveAbsenceDto, exceptId?: string): Promise<void> {
    const other = await this.repository.findOverlapping(tx, dto.personaId, dto.dateFrom, dto.dateTo, exceptId);
    if (!other) return;
    throw new AppException('absence.overlaps', {
      absenceId: other.id,
      personaId: dto.personaId,
      dateFrom: dateOnlyToDots(fromDbDate(other.dateFrom)!),
      dateTo: dateOnlyToDots(fromDbDate(other.dateTo)!),
    });
  }
}

function isUnchanged(existing: Absence, dto: SaveAbsenceDto): boolean {
  return (
    existing.kind === dto.kind &&
    fromDbDate(existing.dateFrom) === dto.dateFrom &&
    fromDbDate(existing.dateTo) === dto.dateTo &&
    existing.note === dto.note
  );
}

/** ФИО — в именительном падеже: «Иванов Иван: отпуск с 01.11.2026 по 14.11.2026». */
function auditParams(fio: string, absence: Pick<Absence, 'kind' | 'dateFrom' | 'dateTo'>) {
  return {
    fio,
    kind: WORK_TIME_MESSAGES.absenceKinds[absence.kind as AbsenceKind].name,
    dateFrom: dateOnlyToDots(fromDbDate(absence.dateFrom)!),
    dateTo: dateOnlyToDots(fromDbDate(absence.dateTo)!),
  };
}

function toAbsenceItem(absence: AbsenceWithPersona): AbsenceItem {
  const { persona } = absence;
  return {
    id: absence.id,
    personaId: absence.personaId,
    fio: personaFullName(persona),
    personaDeleted: persona.deletedAt !== null,
    departmentId: persona.department.id,
    departmentName: persona.department.name,
    // Значения ограничены CHECK в БД — приведение к литералу безопасно.
    kind: absence.kind as AbsenceKind,
    dateFrom: fromDbDate(absence.dateFrom)!,
    dateTo: fromDbDate(absence.dateTo)!,
    note: absence.note,
    createdAt: absence.createdAt.toISOString(),
    updatedAt: absence.updatedAt.toISOString(),
  };
}
