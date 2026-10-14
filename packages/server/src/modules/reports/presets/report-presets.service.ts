import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatErrorMessage,
  personaFullName,
  type Permission,
  type ReportPeriodKind,
  type ReportPreset,
  type ReportType,
  type SaveReportPresetDto,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { fromDbDate } from '../../../common/time/date-only';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PermissionsService } from '../../permissions/permissions.service';
import { ReportPresetsRepository, type ReportPresetRow } from './report-presets.repository';

/**
 * Право на открытие отчёта каждого типа — из `REPORT_CATALOG`. Токен, а не
 * прямое чтение каталога: пока все отчёты под `reports.view`, тест «нельзя
 * сохранить отчёт без права на него» подменяет право одного отчёта.
 */
export const REPORT_PRESET_PERMISSIONS = Symbol('REPORT_PRESET_PERMISSIONS');
export type ReportPresetPermissions = Readonly<Record<ReportType, Permission>>;

export function reportPresetPermissionsFromCatalog(): ReportPresetPermissions {
  return Object.fromEntries(
    Object.entries(REPORT_CATALOG).map(([type, meta]) => [type, meta.permission]),
  ) as Record<ReportType, Permission>;
}

/**
 * «Мои отчёты» (шаг 147): наборы параметров оператора. Только свои — чужой
 * набор не находится (404). Сохранить можно лишь отчёт, который оператор сам
 * может открыть: иначе рассылка этапа 5 выдала бы его по чужим правам.
 */
@Injectable()
export class ReportPresetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ReportPresetsRepository,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(REPORT_PRESET_PERMISSIONS) private readonly reportPermissions: ReportPresetPermissions,
  ) {}

  async list(actor: User): Promise<ReportPreset[]> {
    const rows = await this.repository.findAllByOwner(this.prisma, actor.id);
    // Отчёт, убранный из каталога, не показывается: открыть его нечем.
    return rows.filter((row) => Object.hasOwn(REPORT_CATALOG, row.reportType)).map(toReportPreset);
  }

  async create(dto: SaveReportPresetDto, actor: User): Promise<ReportPreset> {
    await this.assertCanOpen(dto.reportType, actor);
    const id = await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const created = await this.repository.create(tx, actor.id, dto);
        await this.audit.write(tx, {
          type: 'reportPreset.created',
          actor,
          target: { reportPreset: { id: created } },
          params: auditParams(dto.name, dto.reportType),
        });
        return { result: created };
      }),
    );
    return this.get(id, actor);
  }

  async update(id: string, dto: SaveReportPresetDto, actor: User): Promise<ReportPreset> {
    const existing = await this.repository.findByIdForOwner(this.prisma, id, actor.id);
    if (!existing) throw new AppException('common.notFound');
    await this.assertCanOpen(dto.reportType, actor);

    // Без изменений — без записи на SD и без строки журнала.
    if (sameParams(existing, dto)) return toReportPreset(existing);

    await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.repository.replace(tx, id, dto);
        await this.audit.write(tx, {
          type: 'reportPreset.updated',
          actor,
          target: { reportPreset: { id } },
          params: auditParams(dto.name, dto.reportType),
        });
        return { result: undefined };
      }),
    );
    return this.get(id, actor);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findByIdForOwner(this.prisma, id, actor.id);
    if (!existing) throw new AppException('common.notFound');

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, {
        type: 'reportPreset.deleted',
        actor,
        target: { reportPreset: { id } },
        params: auditParams(existing.name, existing.reportType),
      });
      await this.repository.deleteById(tx, id);
      return { result: undefined };
    });
  }

  async get(id: string, actor: User): Promise<ReportPreset> {
    const row = await this.repository.findByIdForOwner(this.prisma, id, actor.id);
    if (!row) throw new AppException('common.notFound');
    return toReportPreset(row);
  }

  private async assertCanOpen(type: ReportType, actor: User): Promise<void> {
    if (!(await this.permissions.has(actor, this.reportPermissions[type]))) {
      throw new AppException('permission.denied');
    }
  }

  /**
   * Вокруг всей транзакции (PATTERNS, «Нарушение ограничений БД»): имя занято
   * у владельца — `reportPreset.nameTaken` с полем; сущности области нет
   * (удалена, пока открыта форма) — ошибка проверки.
   */
  private async guardViolations<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'reportPreset.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('reportPreset.nameTaken', { name }) }, cause: error },
        );
      }
      if (isForeignKeyViolation(error)) throw new AppException('common.validation', undefined, { cause: error });
      throw error;
    }
  }
}

function auditParams(name: string, type: string): { name: string; report: string } {
  const report = Object.hasOwn(REPORT_CATALOG, type) ? REPORT_MESSAGES.types[type as ReportType].title : type;
  return { name, report };
}

/** Области сортируются по имени: порядка у пары «набор — сущность» нет. */
function byName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function toReportPreset(row: ReportPresetRow): ReportPreset {
  return {
    id: row.id,
    name: row.name,
    reportType: row.reportType as ReportType,
    period: row.periodKind as ReportPeriodKind,
    from: fromDbDate(row.dateFrom),
    to: fromDbDate(row.dateTo),
    includeNested: row.includeNested,
    departments: byName(row.departments.map(({ department }) => ({ id: department.id, name: department.name }))),
    personas: byName(
      row.personas.map(({ persona }) => ({
        id: persona.id,
        name: personaFullName(persona),
        deleted: persona.deletedAt !== null,
      })),
    ),
    territories: byName(
      row.territories.map(({ territory }) => ({
        id: territory.id,
        name: territory.name,
        hidden: territory.deletedAt !== null,
      })),
    ),
    devices: byName(row.devices.map(({ device }) => ({ id: device.id, name: device.name }))),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Совпадают ли сохранённые параметры с новыми — порядок в списках не важен. */
function sameParams(row: ReportPresetRow, dto: SaveReportPresetDto): boolean {
  const sorted = <T extends string | number>(ids: readonly T[]) => [...ids].map(String).sort().join(',');
  return (
    row.name === dto.name &&
    row.reportType === dto.reportType &&
    row.periodKind === dto.period &&
    fromDbDate(row.dateFrom) === dto.from &&
    fromDbDate(row.dateTo) === dto.to &&
    row.includeNested === dto.includeNested &&
    sorted(row.departments.map((item) => item.department.id)) === sorted(dto.departments) &&
    sorted(row.personas.map((item) => item.persona.id)) === sorted(dto.personas) &&
    sorted(row.territories.map((item) => item.territory.id)) === sorted(dto.territories) &&
    sorted(row.devices.map((item) => item.device.id)) === sorted(dto.devices)
  );
}
