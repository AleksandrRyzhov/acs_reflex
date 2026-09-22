import { Inject, Injectable } from '@nestjs/common';
import { AppException, formatErrorMessage, type PositionItem, type SavePositionDto } from '@reflex/shared';
import type { Position, User } from '../../../generated/prisma/client';
import { isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import { PositionsRepository } from './positions.repository';

@Injectable()
export class PositionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PositionsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(): Promise<PositionItem[]> {
    const positions = await this.repository.findAll(this.prisma);
    return positions.map(toPositionItem);
  }

  async get(id: string): Promise<PositionItem> {
    const position = await this.repository.findById(this.prisma, id);
    if (!position) throw new AppException('common.notFound');
    return toPositionItem(position);
  }

  async create(dto: SavePositionDto, actor: User): Promise<PositionItem> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const position = await this.repository.create(tx, dto.name);

        await this.audit.write(tx, {
          type: 'position.created',
          actor,
          target: { position: { id: position.id, name: position.name } },
          params: { name: position.name },
        });

        return { result: position };
      }),
    );

    return this.get(created.id);
  }

  async update(id: string, dto: SavePositionDto, actor: User): Promise<PositionItem> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    if (existing.name === dto.name) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      return toPositionItem(existing);
    }

    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const updated = await this.repository.update(tx, id, dto.name);

        await this.audit.write(tx, {
          type: 'position.updated',
          actor,
          target: { position: { id: updated.id, name: updated.name } },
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

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Событие пишется до удаления — тот же порядок, что и у устройств:
      // после delete строки position уже нет, и вставка события
      // с entityId упала бы на несуществующую ссылку. Ограничения
      // «нельзя удалить должность, если есть сотрудники» здесь нет —
      // связь появится на шаге 57 и обнулится через SetNull.
      await this.audit.write(tx, {
        type: 'position.deleted',
        actor,
        target: { position: { id: existing.id, name: existing.name } },
        params: { name: existing.name },
      });

      await this.repository.deleteById(tx, id);

      return { result: undefined };
    });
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
          'position.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('position.nameTaken', { name }) }, cause: error },
        );
      }
      throw error;
    }
  }
}

function toPositionItem(position: Position): PositionItem {
  return {
    id: position.id,
    name: position.name,
    createdAt: position.createdAt.toISOString(),
    updatedAt: position.updatedAt.toISOString(),
  };
}
