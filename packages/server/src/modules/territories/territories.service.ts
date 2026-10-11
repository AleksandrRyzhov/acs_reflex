import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type ListTerritoriesQuery,
  type DevicePlacement,
  type PlacementDirection,
  type SaveTerritoryDto,
  type TerritoryItem,
  type TerritoryLayout,
  type TerritoryRef,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { ADVISORY_LOCKS, takeAdvisoryLock } from '../../common/database/advisory-locks';
import { isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import {
  TerritoriesRepository,
  type LayoutDoorRow,
  type LayoutZone,
  type TerritoryWithDoorCount,
} from './territories.repository';

/**
 * Справочник зон (шаг 130, ADR-0025). Отличия от должностей: номер — `Int`,
 * а «удаление» — скрытие с восстановлением: на зону ссылаются строки проходов.
 */
@Injectable()
export class TerritoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: TerritoriesRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(query: ListTerritoriesQuery): Promise<TerritoryItem[]> {
    const territories = await this.repository.findAll(this.prisma, query.deleted === 'true');
    return territories.map(toTerritoryItem);
  }

  /**
   * Экран «Территории» (шаг 132): нескрытые зоны и все двери — два запроса.
   * Не через DevicesService: экрану хватает `territories.view`, а модуль зон
   * не тянет за собой модуль устройств.
   */
  async layout(): Promise<TerritoryLayout> {
    const [territories, doors] = await Promise.all([
      this.repository.findAll(this.prisma, false),
      this.repository.findLayoutDoors(this.prisma),
    ]);
    return {
      territories: territories.map(toTerritoryItem),
      doors: doors.map((door) => ({ deviceId: door.id, deviceName: door.name, placement: toPlacement(door) })),
    };
  }

  /** Скрытая тоже читается: на неё ведут ссылки из журнала. */
  async get(id: number): Promise<TerritoryItem> {
    const territory = await this.repository.findById(this.prisma, id);
    if (!territory) throw new AppException('territory.notFound');
    return toTerritoryItem(territory);
  }

  async create(dto: SaveTerritoryDto, actor: User): Promise<TerritoryItem> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const territory = await this.repository.create(tx, { name: dto.name, description: dto.description });

        await this.audit.write(tx, {
          type: 'territory.created',
          actor,
          target: { territory: { id: territory.id, name: territory.name } },
          params: { name: territory.name },
        });

        return { result: territory };
      }),
    );

    return toTerritoryItem(created);
  }

  async update(id: number, dto: SaveTerritoryDto, actor: User): Promise<TerritoryItem> {
    const existing = await this.repository.findById(this.prisma, id);
    // Скрытую не меняют: сначала восстановить — иначе правка уходит туда, где её никто не видит.
    if (!existing || existing.deletedAt) throw new AppException('territory.notFound');

    if (existing.name === dto.name && existing.description === dto.description) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      return toTerritoryItem(existing);
    }

    const updated = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const territory = await this.repository.update(tx, id, { name: dto.name, description: dto.description });

        await this.audit.write(tx, {
          type: 'territory.updated',
          actor,
          target: { territory: { id: territory.id, name: territory.name } },
          params: { name: territory.name },
        });

        return { result: territory };
      }),
    );

    return toTerritoryItem(updated);
  }

  /** «Удалить» — скрыть (ADR-0025, п. 3). Зону с дверями или в группах доступа — нельзя. */
  async remove(id: number, actor: User): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Та же блокировка, что у размещения дверей и состава групп (ADR-0026, п. 6):
      // иначе дверь, поставленная в зону между проверкой и скрытием, осталась бы
      // в скрытой зоне.
      await takeAdvisoryLock(tx, ADVISORY_LOCKS.accessLayout);

      // Читается под блокировкой, а не до транзакции: состояние могло смениться.
      const existing = await this.repository.findById(tx, id);
      if (!existing || existing.deletedAt) throw new AppException('territory.notFound');

      const usage = await this.repository.findUsage(tx, id);
      if (usage.devices.length > 0 || usage.groups.length > 0) {
        const params = { name: existing.name, devices: usage.devices.join(', '), groups: usage.groups.join(', ') };
        const code =
          usage.groups.length === 0 ? 'territory.hasDoors' : usage.devices.length === 0 ? 'territory.inGroups' : 'territory.inUse';
        throw new AppException(code, params);
      }

      await this.repository.setDeletedAt(tx, id, new Date());

      await this.audit.write(tx, {
        type: 'territory.deleted',
        actor,
        target: { territory: { id: existing.id, name: existing.name } },
        params: { name: existing.name },
      });

      return { result: undefined };
    });
  }

  async restore(id: number, actor: User): Promise<TerritoryItem> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('territory.notFound');
    // Нескрытую восстанавливать нечего — без записи и без события.
    if (!existing.deletedAt) return toTerritoryItem(existing);

    // Имя могла занять новая зона: частичный индекс имени ответит P2002.
    const restored = await this.wrapUniqueViolation(existing.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const territory = await this.repository.setDeletedAt(tx, id, null);

        await this.audit.write(tx, {
          type: 'territory.restored',
          actor,
          target: { territory: { id: territory.id, name: territory.name } },
          params: { name: territory.name },
        });

        return { result: territory };
      }),
    );

    return toTerritoryItem(restored);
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
          'territory.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('territory.nameTaken', { name }) }, cause: error },
        );
      }
      throw error;
    }
  }
}

function toTerritoryItem(territory: TerritoryWithDoorCount): TerritoryItem {
  return {
    id: territory.id,
    name: territory.name,
    description: territory.description,
    deleted: territory.deletedAt !== null,
    deviceCount: territory.doorCount,
    createdAt: territory.createdAt.toISOString(),
    updatedAt: territory.updatedAt.toISOString(),
  };
}

/** Размещение двери — та же форма, что `DeviceItem.placement` (шаг 131). */
function toPlacement(door: LayoutDoorRow): DevicePlacement | null {
  if (door.territory === null) return null;
  return {
    territory: toTerritoryRef(door.territory),
    outer: door.outerTerritory === null ? null : toTerritoryRef(door.outerTerritory),
    // CHECK devices_placement: in / out / NULL.
    terminalDirection: door.terminalDirection as PlacementDirection | null,
    buttonDirection: door.buttonDirection as PlacementDirection | null,
  };
}

function toTerritoryRef(zone: LayoutZone): TerritoryRef {
  return { id: zone.id, name: zone.name, deleted: zone.deletedAt !== null };
}
