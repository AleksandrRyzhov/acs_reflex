import { Injectable } from '@nestjs/common';
import {
  AppException,
  BULK_MAX_PERSONAS,
  formatErrorMessage,
  type BulkOperation,
  type PersonaFieldChange,
} from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';
import { AccessGroupsRepository } from '../../access-groups/access-groups.repository';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PositionsRepository } from '../../positions/positions.repository';
import { diffPersona } from '../history/persona-diff';
import { PersonaLabelsLoader, type PersonaLabels } from '../history/persona-labels';
import { personaState, type PersonaState } from '../history/persona-state';
import { PersonasRepository, type PersonaWithReferences } from '../personas.repository';
import { bulkFingerprint } from './bulk-fingerprint';
import { applyBulkOperation } from './bulk-operation';

export interface BulkPlanItem {
  persona: PersonaWithReferences;
  /** Изменения полей; у удаления — пусто. */
  changes: PersonaFieldChange[];
}

export interface BulkPlan {
  matched: number;
  /** Кого операция изменит (при удалении — всех подошедших), по ФИО. */
  affected: BulkPlanItem[];
  unchanged: number;
  /** Срок доступа: у кого после операции начало окажется позже конца. */
  conflicts: Array<{ persona: PersonaWithReferences; after: PersonaState }>;
  labels: PersonaLabels;
  fingerprint: string;
}

/**
 * План массовой операции — одна функция для предпросмотра (шаг 75)
 * и применения (шаг 76): иначе предпросмотр и результат разойдутся
 * (сценарий приёмки №5). Ничего не пишет.
 */
@Injectable()
export class PersonaBulkPlanner {
  constructor(
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly positions: PositionsRepository,
    private readonly accessGroups: AccessGroupsRepository,
    private readonly labelsLoader: PersonaLabelsLoader,
  ) {}

  /** `where` собирает вызывающий: предпросмотр — из условий, применение (шаг 76) — из условий и заблокированных id. */
  async plan(db: PrismaLike, where: Prisma.PersonaWhereInput, operation: BulkOperation): Promise<BulkPlan> {
    // До загрузки строк: тысячи лишних строк на Pi читать незачем.
    const count = await this.personas.count(db, where);
    if (count > BULK_MAX_PERSONAS) {
      throw new AppException('persona.bulkTooLarge', { count, max: BULK_MAX_PERSONAS });
    }

    const rows = await this.personas.findForBulk(db, where);
    const labels = await this.labelsLoader.load(db);
    await this.assertTargetExists(db, operation);

    const affected: BulkPlanItem[] = [];
    const conflicts: BulkPlan['conflicts'] = [];
    let unchanged = 0;

    for (const persona of rows) {
      if (operation.kind === 'delete') {
        affected.push({ persona, changes: [] });
        continue;
      }

      const before = personaState(persona);
      const after = applyBulkOperation(before, operation);
      if (after.validFrom !== null && after.validUntil !== null && after.validFrom > after.validUntil) {
        conflicts.push({ persona, after });
        continue;
      }

      const changes = diffPersona(before, after, labels);
      if (changes.length === 0) unchanged += 1;
      else affected.push({ persona, changes });
    }

    return {
      matched: rows.length,
      affected,
      unchanged,
      conflicts,
      labels,
      fingerprint: bulkFingerprint(affected.map((item) => item.persona.id)),
    };
  }

  /**
   * Через findById, а не через labels: подпись несуществующего id — ошибка
   * разработчика (шаг 72), и оператор получил бы 500 вместо понятного ответа.
   * Путь в fieldErrors — как у ZodValidationPipe для тела `{ operation: … }`.
   */
  private async assertTargetExists(db: PrismaLike, operation: BulkOperation): Promise<void> {
    let field: string | null = null;
    switch (operation.kind) {
      case 'accessGroup':
        if (!(await this.accessGroups.findById(db, operation.accessGroupId))) field = 'operation.accessGroupId';
        break;
      case 'department':
        if (!(await this.departments.findById(db, operation.departmentId))) field = 'operation.departmentId';
        break;
      case 'position':
        if (operation.positionId !== null && !(await this.positions.findById(db, operation.positionId))) {
          field = 'operation.positionId';
        }
        break;
      case 'validity':
      case 'delete':
        break;
    }

    if (field !== null) {
      throw new AppException(
        'persona.referenceNotFound',
        {},
        { fieldErrors: { [field]: formatErrorMessage('persona.referenceNotFound') } },
      );
    }
  }
}
