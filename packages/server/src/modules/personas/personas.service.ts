import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  normalizePersonaName,
  personaFullName,
  type PersonaDepartmentCounts,
  type PersonaDetail,
  type PersonaReference,
  type SavePersonaDto,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import type { TransactionClient } from '../../database/transaction.types';
import { PrismaService } from '../../database/prisma.service';
import { AccessGroupsRepository } from '../access-groups/access-groups.repository';
import { AuditWriter } from '../audit/audit.writer';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PositionsRepository } from '../positions/positions.repository';
import { PersonasRepository, personaValidity, type PersonaWithReferences } from './personas.repository';

@Injectable()
export class PersonasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly accessGroups: AccessGroupsRepository,
    private readonly positions: PositionsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Справочник для формы: подразделения, должности, группы доступа —
   * под правом `personas.view`, независимо от прав на сами справочники
   * (тот же приём, что и у AccessGroupsService.reference, шаг 54).
   */
  async reference(): Promise<PersonaReference> {
    const [departments, positions, accessGroups] = await Promise.all([
      this.departments.findAll(this.prisma),
      this.positions.findAll(this.prisma),
      this.accessGroups.findAll(this.prisma),
    ]);
    return {
      departments: departments.map((department) => ({
        id: department.id,
        name: department.name,
        parentId: department.parentId,
        sortOrder: department.sortOrder,
      })),
      positions: positions.map((position) => ({ id: position.id, name: position.name })),
      accessGroups: accessGroups.map((accessGroup) => ({ id: accessGroup.id, name: accessGroup.name })),
    };
  }

  /** Число активных сотрудников по подразделению — только прямые, сумму по поддереву считает клиент. */
  async departmentCounts(): Promise<PersonaDepartmentCounts> {
    const counts = await this.repository.countActiveByDepartment(this.prisma);
    return Object.fromEntries(counts);
  }

  async get(id: string): Promise<PersonaDetail> {
    const persona = await this.repository.findById(this.prisma, id);
    if (!persona) throw new AppException('common.notFound');
    return toPersonaDetail(persona);
  }

  async create(dto: SavePersonaDto, actor: User): Promise<PersonaDetail> {
    const searchName = normalizePersonaName(dto);

    if (!dto.confirmDuplicateFio) {
      await this.assertNoDuplicateFio(searchName);
    }

    const created = await this.wrapConstraintViolations(dto, async () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.assertReferencesExist(tx, dto);
        await this.assertPersonnelNumberFree(tx, dto.personnelNumber);

        const persona = await this.repository.create(tx, dto, searchName);
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.created',
          actor,
          target: { persona: { id: persona.id, fio } },
          params: { fio },
        });

        return { result: persona };
      }),
    );

    return toPersonaDetail(created);
  }

  async update(id: string, dto: SavePersonaDto, actor: User): Promise<PersonaDetail> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    const searchName = normalizePersonaName(dto);
    if (searchName !== existing.searchName && !dto.confirmDuplicateFio) {
      await this.assertNoDuplicateFio(searchName, id);
    }

    if (isUnchanged(existing, dto)) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      return toPersonaDetail(existing);
    }

    const updated = await this.wrapConstraintViolations(dto, async () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.assertReferencesExist(tx, dto);
        await this.assertPersonnelNumberFree(tx, dto.personnelNumber, id);

        const persona = await this.repository.update(tx, id, dto, searchName);
        const fio = personaFullName(persona);

        await this.audit.write(tx, {
          type: 'persona.updated',
          actor,
          target: { persona: { id: persona.id, fio } },
          params: { fio },
        });

        return { result: persona };
      }),
    );

    return toPersonaDetail(updated);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    const fio = personaFullName(existing);

    // Метод короткий и линейный: шаги 65–67 допишут сюда отзыв карт,
    // автономеров и пин-кода — с событием отзыва на каждый, до события
    // persona.deleted (см. README, «Мягкое удаление отзывает пропуска»).
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.softDelete(tx, id);

      await this.audit.write(tx, {
        type: 'persona.deleted',
        actor,
        target: { persona: { id, fio } },
        params: { fio },
      });

      return { result: undefined };
    });
  }

  /** Проверка однофамильцев — предупреждение, а не инвариант: гонка здесь не важна, идёт до транзакции. */
  private async assertNoDuplicateFio(searchName: string, excludeId?: string): Promise<void> {
    const duplicates = await this.repository.findActiveByName(this.prisma, searchName, excludeId);
    if (duplicates.length > 0) {
      const first = duplicates[0]!;
      throw new AppException('persona.fioExists', {
        fio: personaFullName(first),
        personaId: first.id,
        count: duplicates.length,
      });
    }
  }

  private async assertReferencesExist(tx: TransactionClient, dto: SavePersonaDto): Promise<void> {
    const [department, accessGroup, position] = await Promise.all([
      this.departments.findById(tx, dto.departmentId),
      this.accessGroups.findById(tx, dto.accessGroupId),
      dto.positionId ? this.positions.findById(tx, dto.positionId) : Promise.resolve(null),
    ]);

    const message = formatErrorMessage('persona.referenceNotFound');
    const fieldErrors: Record<string, string> = {};
    if (!department) fieldErrors.departmentId = message;
    if (!accessGroup) fieldErrors.accessGroupId = message;
    if (dto.positionId && !position) fieldErrors.positionId = message;

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppException('persona.referenceNotFound', {}, { fieldErrors });
    }
  }

  private async assertPersonnelNumberFree(
    tx: TransactionClient,
    personnelNumber: string | null,
    excludeId?: string,
  ): Promise<void> {
    if (personnelNumber === null) return;

    const owner = await this.repository.findActiveByPersonnelNumber(tx, personnelNumber, excludeId);
    if (owner) {
      const params = { personnelNumber, fio: personaFullName(owner), personaId: owner.id };
      throw new AppException('persona.personnelNumberTaken', params, {
        fieldErrors: { personnelNumber: formatErrorMessage('persona.personnelNumberTaken', params) },
      });
    }
  }

  /**
   * P2002 по индексу табельного номера → перечитать владельца (гонка
   * между предварительной проверкой и коммитом) и бросить ту же доменную
   * ошибку. P2003 → ссылка на подразделение/группу/должность исчезла
   * между проверкой и вставкой.
   */
  private async wrapConstraintViolations<T>(
    dto: SavePersonaDto,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error) && dto.personnelNumber !== null) {
        const owner = await this.repository.findActiveByPersonnelNumber(this.prisma, dto.personnelNumber);
        if (owner) {
          const params = { personnelNumber: dto.personnelNumber, fio: personaFullName(owner), personaId: owner.id };
          throw new AppException('persona.personnelNumberTaken', params, {
            fieldErrors: { personnelNumber: formatErrorMessage('persona.personnelNumberTaken', params) },
            cause: error,
          });
        }
      }
      if (isForeignKeyViolation(error)) {
        throw new AppException('persona.referenceNotFound', {}, { cause: error });
      }
      throw error;
    }
  }
}

function isUnchanged(existing: PersonaWithReferences, dto: SavePersonaDto): boolean {
  const validity = personaValidity(existing);
  return (
    existing.lastName === dto.lastName &&
    existing.firstName === dto.firstName &&
    existing.middleName === dto.middleName &&
    existing.personnelNumber === dto.personnelNumber &&
    existing.departmentId === dto.departmentId &&
    existing.accessGroupId === dto.accessGroupId &&
    existing.positionId === dto.positionId &&
    existing.phone === dto.phone &&
    existing.note === dto.note &&
    validity.validFrom === dto.validFrom &&
    validity.validUntil === dto.validUntil
  );
}

function toPersonaDetail(persona: PersonaWithReferences): PersonaDetail {
  const validity = personaValidity(persona);
  return {
    id: persona.id,
    lastName: persona.lastName,
    firstName: persona.firstName,
    middleName: persona.middleName,
    fio: personaFullName(persona),
    personnelNumber: persona.personnelNumber,
    department: persona.department,
    position: persona.position,
    accessGroup: persona.accessGroup,
    phone: persona.phone,
    note: persona.note,
    validFrom: validity.validFrom,
    validUntil: validity.validUntil,
    createdAt: persona.createdAt.toISOString(),
    updatedAt: persona.updatedAt.toISOString(),
  };
}
