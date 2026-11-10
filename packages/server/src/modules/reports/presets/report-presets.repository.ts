import { Injectable } from '@nestjs/common';
import type { SaveReportPresetDto } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import { toDbDate } from '../../../common/time/date-only';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Область набора с именами — по запросу на вид сущности (Prisma собирает
 * `IN (…)`), а не по строке. Сотрудники — включая мягко удалённых, зоны —
 * включая скрытых: они остаются в наборе с пометкой (шаг 147). Это не список
 * сотрудников, поэтому мимо `PersonasRepository`.
 */
const PRESET_INCLUDE = {
  departments: { select: { department: { select: { id: true, name: true } } } },
  personas: {
    select: { persona: { select: { id: true, lastName: true, firstName: true, middleName: true, deletedAt: true } } },
  },
  territories: { select: { territory: { select: { id: true, name: true, deletedAt: true } } } },
  devices: { select: { device: { select: { id: true, name: true } } } },
} satisfies Prisma.ReportPresetInclude;

export type ReportPresetRow = Prisma.ReportPresetGetPayload<{ include: typeof PRESET_INCLUDE }>;

/**
 * `report_presets` и четыре таблицы области (ADR-0029, п. 8). Владелец — в
 * каждом запросе чтения: чужой набор не находится вовсе (404, а не 403).
 */
@Injectable()
export class ReportPresetsRepository {
  async findAllByOwner(db: PrismaLike, ownerUserId: string): Promise<ReportPresetRow[]> {
    return db.reportPreset.findMany({ where: { ownerUserId }, include: PRESET_INCLUDE, orderBy: { name: 'asc' } });
  }

  async findByIdForOwner(db: PrismaLike, id: string, ownerUserId: string): Promise<ReportPresetRow | null> {
    return db.reportPreset.findFirst({ where: { id, ownerUserId }, include: PRESET_INCLUDE });
  }

  async create(db: PrismaLike, ownerUserId: string, dto: SaveReportPresetDto): Promise<string> {
    const { id } = await db.reportPreset.create({ data: { ownerUserId, ...columns(dto) }, select: { id: true } });
    await this.insertScope(db, id, dto);
    return id;
  }

  /** Замена целиком: параметры — `UPDATE`, область — удалить и вставить заново. */
  async replace(db: PrismaLike, id: string, dto: SaveReportPresetDto): Promise<void> {
    await db.reportPreset.update({ where: { id }, data: columns(dto) });
    await db.reportPresetDepartment.deleteMany({ where: { presetId: id } });
    await db.reportPresetPersona.deleteMany({ where: { presetId: id } });
    await db.reportPresetTerritory.deleteMany({ where: { presetId: id } });
    await db.reportPresetDevice.deleteMany({ where: { presetId: id } });
    await this.insertScope(db, id, dto);
  }

  /** Область уходит каскадом. */
  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.reportPreset.delete({ where: { id } });
  }

  private async insertScope(db: PrismaLike, presetId: string, dto: SaveReportPresetDto): Promise<void> {
    if (dto.departments.length > 0) {
      await db.reportPresetDepartment.createMany({
        data: dto.departments.map((departmentId) => ({ presetId, departmentId })),
      });
    }
    if (dto.personas.length > 0) {
      await db.reportPresetPersona.createMany({ data: dto.personas.map((personaId) => ({ presetId, personaId })) });
    }
    if (dto.territories.length > 0) {
      await db.reportPresetTerritory.createMany({
        data: dto.territories.map((territoryId) => ({ presetId, territoryId })),
      });
    }
    if (dto.devices.length > 0) {
      await db.reportPresetDevice.createMany({ data: dto.devices.map((deviceId) => ({ presetId, deviceId })) });
    }
  }
}

function columns(dto: SaveReportPresetDto) {
  return {
    name: dto.name,
    reportType: dto.reportType,
    periodKind: dto.period,
    dateFrom: toDbDate(dto.from),
    dateTo: toDbDate(dto.to),
    includeNested: dto.includeNested,
    // 0 — без порога: в колонке NULL.
    thresholdMinutes: dto.threshold > 0 ? dto.threshold : null,
    includeArchive: dto.includeArchive,
  };
}
