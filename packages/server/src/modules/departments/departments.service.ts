import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type CreateDepartmentDto,
  type DepartmentItem,
  type MoveDepartmentDto,
  type RenameDepartmentDto,
} from '@reflex/shared';
import type { Department, User } from '../../../generated/prisma/client';
import { ADVISORY_LOCKS, takeAdvisoryLock } from '../../common/database/advisory-locks';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { AuditWriter } from '../audit/audit.writer';
import { depthFromPath, descendantsPathPrefix } from './department-path';
import { DepartmentsRepository } from './departments.repository';

@Injectable()
export class DepartmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DepartmentsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(): Promise<DepartmentItem[]> {
    const departments = await this.repository.findAll(this.prisma);
    const childCounts = await this.repository.countChildrenByParent(this.prisma);
    return departments.map((department) => toDepartmentItem(department, childCounts.get(department.id) ?? 0));
  }

  async get(id: string): Promise<DepartmentItem> {
    const department = await this.repository.findById(this.prisma, id);
    if (!department) throw new AppException('common.notFound');
    const childCount = await this.repository.countChildren(this.prisma, id);
    return toDepartmentItem(department, childCount);
  }

  async create(dto: CreateDepartmentDto, actor: User): Promise<DepartmentItem> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await takeAdvisoryLock(tx, ADVISORY_LOCKS.departmentsTree);

        const parent = await this.findParentOrThrow(tx, dto.parentId);
        const path = parent ? descendantsPathPrefix(parent) : '';
        const depth = depthFromPath(path);
        const sortOrder = (await this.repository.maxSortOrder(tx, dto.parentId)) + 1;

        const department = await this.repository.create(tx, {
          name: dto.name,
          parentId: dto.parentId,
          path,
          depth,
          sortOrder,
        });

        await this.audit.write(tx, {
          type: 'department.created',
          actor,
          target: { department: { id: department.id, name: department.name } },
          params: { name: department.name },
        });

        return { result: department };
      }),
    );

    return this.get(created.id);
  }

  async rename(id: string, dto: RenameDepartmentDto, actor: User): Promise<DepartmentItem> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    if (existing.name === dto.name) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      const childCount = await this.repository.countChildren(this.prisma, id);
      return toDepartmentItem(existing, childCount);
    }

    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const updated = await this.repository.rename(tx, id, dto.name);

        await this.audit.write(tx, {
          type: 'department.updated',
          actor,
          target: { department: { id: updated.id, name: updated.name } },
          params: { name: updated.name },
        });

        return { result: updated };
      }),
    );

    return this.get(id);
  }

  async move(id: string, dto: MoveDepartmentDto, actor: User): Promise<DepartmentItem> {
    let nodeName = '';

    // Имя проверяется заранее, но конфликт может возникнуть и на коммите
    // (сосед добавлен между проверкой и записью) — поэтому оборачиваем
    // всю транзакцию, а не только вызов moveNode внутри неё.
    await this.wrapUniqueViolation(
      () => nodeName,
      () =>
        withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
          await takeAdvisoryLock(tx, ADVISORY_LOCKS.departmentsTree);

          const node = await this.repository.findById(tx, id);
          if (!node) throw new AppException('common.notFound');
          nodeName = node.name;

          const newParent = await this.findParentOrThrow(tx, dto.parentId);

          if (dto.parentId !== null) {
            const subtreeIds = await this.repository.findSubtreeIds(tx, id);
            if (subtreeIds.includes(dto.parentId)) {
              throw new AppException('department.moveCycle', { name: node.name });
            }
          }

          const parentChanged = node.parentId !== dto.parentId;

          // oldPrefix — обязательно до обновления самого узла: посчитанный
          // после, он совпадёт с newPrefix, и UPDATE поддерева не найдёт потомков.
          const oldPrefix = descendantsPathPrefix(node);
          const newPath = newParent ? descendantsPathPrefix(newParent) : '';
          const newDepth = depthFromPath(newPath);

          const siblings = await this.repository.findSiblings(tx, dto.parentId, id);
          if (siblings.some((sibling) => sibling.name === node.name)) {
            throw new AppException(
              'department.nameTaken',
              { name: node.name },
              { fieldErrors: { name: formatErrorMessage('department.nameTaken', { name: node.name }) } },
            );
          }

          const order = insertAtIndex(siblings, id, dto.index);
          const sortOrder = order.indexOf(id);
          const samePlace = !parentChanged && node.sortOrder === sortOrder;

          if (!samePlace) {
            await this.repository.moveNode(tx, id, {
              parentId: dto.parentId,
              path: newPath,
              depth: newDepth,
              sortOrder,
            });
          }

          if (parentChanged) {
            const newPrefix = descendantsPathPrefix({ id, path: newPath });
            await this.repository.reparentSubtree(tx, oldPrefix, newPrefix, newDepth - node.depth);
          }

          // Перенумеровать только соседей, у которых позиция реально сдвинулась —
          // лишняя запись изнашивает SD-карту.
          for (const [index, siblingId] of order.entries()) {
            if (siblingId === id) continue;
            const sibling = siblings.find((candidate) => candidate.id === siblingId)!;
            if (sibling.sortOrder !== index) {
              await this.repository.updateSortOrder(tx, siblingId, index);
            }
          }

          if (samePlace) {
            return { result: undefined };
          }

          if (parentChanged) {
            await this.audit.write(tx, {
              type: newParent ? 'department.moved' : 'department.movedToRoot',
              actor,
              target: { department: { id: node.id, name: node.name } },
              params: newParent ? { name: node.name, parentName: newParent.name } : { name: node.name },
            });
          } else {
            await this.audit.write(tx, {
              type: 'department.updated',
              actor,
              target: { department: { id: node.id, name: node.name } },
              params: { name: node.name },
            });
          }

          return { result: undefined };
        }),
    );

    return this.get(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    await this.assertNoChildren(existing);

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Событие пишется до удаления — тот же порядок, что и у устройств
        // и должностей: после delete строки уже нет, и вставка события
        // с departmentId упала бы, не успев сослаться на существующую запись.
        await this.audit.write(tx, {
          type: 'department.deleted',
          actor,
          target: { department: { id: existing.id, name: existing.name } },
          params: { name: existing.name },
        });

        await this.repository.deleteById(tx, id);

        return { result: undefined };
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        // Ребёнка добавили между проверкой и удалением — перечитываем,
        // чтобы сообщение не улетело с устаревшим набором данных.
        // Отказ мог прийти и от ссылки сотрудника (personas.department_id,
        // шаг 57) — детей проверяем первыми: у обеих причин один и тот же
        // P2003, а различить их можно только повторным запросом, не по коду.
        const fresh = await this.repository.findById(this.prisma, id);
        if (fresh) {
          await this.assertNoChildren(fresh);
          throw new AppException('department.hasPersonas', { name: fresh.name });
        }
      }
      throw error;
    }
  }

  private async findParentOrThrow(tx: TransactionClient, parentId: string | null): Promise<Department | null> {
    if (parentId === null) return null;

    const parent = await this.repository.findById(tx, parentId);
    if (!parent) {
      throw new AppException(
        'department.parentNotFound',
        {},
        { fieldErrors: { parentId: formatErrorMessage('department.parentNotFound') } },
      );
    }
    return parent;
  }

  private async assertNoChildren(department: Department): Promise<void> {
    const childrenCount = await this.repository.countChildren(this.prisma, department.id);
    if (childrenCount > 0) {
      throw new AppException('department.hasChildren', { name: department.name });
    }
  }

  /**
   * Переводит нарушение уникального индекса имени в доменную ошибку.
   * fieldErrors.name дублирует текст сообщения: форма подсвечивает
   * поле сама, без отдельной обработки этого кода на клиенте.
   */
  private async wrapUniqueViolation<T>(name: string | (() => string), operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        const resolvedName = typeof name === 'function' ? name() : name;
        throw new AppException(
          'department.nameTaken',
          { name: resolvedName },
          { fieldErrors: { name: formatErrorMessage('department.nameTaken', { name: resolvedName }) }, cause: error },
        );
      }
      throw error;
    }
  }
}

/** Вставляет id узла на позицию index среди id соседей (index больше длины — в конец). */
function insertAtIndex(siblings: readonly Department[], id: string, index: number): string[] {
  const ids = siblings.map((sibling) => sibling.id);
  const position = Math.min(index, ids.length);
  ids.splice(position, 0, id);
  return ids;
}

function toDepartmentItem(department: Department, childCount: number): DepartmentItem {
  return {
    id: department.id,
    name: department.name,
    parentId: department.parentId,
    path: department.path,
    depth: department.depth,
    sortOrder: department.sortOrder,
    childCount,
    createdAt: department.createdAt.toISOString(),
    updatedAt: department.updatedAt.toISOString(),
  };
}
