import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  ERROR_CATALOG,
  formatErrorMessage,
  nextRun,
  REPORT_PDF_MAX_ROWS,
  reportDeliveryTime,
  UI_MESSAGES,
  type ErrorCode,
  type NotificationChannel,
  type NotificationRecipientStatus,
  type ReportDeliveryFormat,
  type ReportDeliveryFrequency,
  type ReportDeliveryItem,
  type ReportDeliveryRunStatus,
  type ReportType,
  type SaveReportDeliveryDto,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { REPORT_CLOCK, REPORT_TIME_ZONE, type ReportClock } from '../../reports/report-definition';
import { ReportPresetsRepository } from '../../reports/presets/report-presets.repository';
import { ReportDeliveryScheduler } from './report-delivery-scheduler';
import { deliverySchedule, ReportDeliveriesRepository, type ReportDeliveryRow } from './report-deliveries.repository';

/**
 * Отчёты по расписанию (шаг 166, ADR-0032, п. 5): справочник рассылок. Набор —
 * только свой: владелец рассылки — владелец набора, отчёт строится с его
 * текущими правами (проверяет планировщик в момент запуска). Чужой набор не
 * находится — 404, как в «Моих отчётах» (шаг 147). Список и изменение чужих
 * рассылок — по праву `notifications.*`.
 */
@Injectable()
export class ReportDeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ReportDeliveriesRepository,
    private readonly presets: ReportPresetsRepository,
    private readonly scheduler: ReportDeliveryScheduler,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(REPORT_TIME_ZONE) private readonly timeZone: string,
    @Inject(REPORT_CLOCK) private readonly clock: ReportClock,
  ) {}

  async list(): Promise<ReportDeliveryItem[]> {
    const now = this.clock();
    return (await this.repository.findAll(this.prisma)).map((row) => this.toItem(row, now));
  }

  async get(id: string): Promise<ReportDeliveryItem> {
    return this.toItem(await this.find(id), this.clock());
  }

  async create(dto: SaveReportDeliveryDto, actor: User): Promise<ReportDeliveryItem> {
    await this.assertOwnPreset(dto.presetId, actor);
    const id = await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const created = await this.repository.create(tx, dto);
        await this.audit.write(tx, {
          type: 'reportDelivery.created',
          actor,
          target: { reportDelivery: { id: created, name: dto.name } },
          params: { name: dto.name },
        });
        return { result: created };
      }),
    );
    return this.get(id);
  }

  /** Дни и получатели заменяются целиком; набор — снова только свой (владелец может смениться). */
  async update(id: string, dto: SaveReportDeliveryDto, actor: User): Promise<ReportDeliveryItem> {
    const existing = await this.find(id);
    await this.assertOwnPreset(dto.presetId, actor);

    // Без изменений — без записи на SD и без строки журнала.
    if (sameDelivery(existing, dto)) return this.toItem(existing, this.clock());

    await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.repository.replace(tx, id, dto);
        await this.audit.write(tx, {
          type: 'reportDelivery.updated',
          actor,
          target: { reportDelivery: { id, name: dto.name } },
          params: { name: dto.name },
        });
        return { result: undefined };
      }),
    );
    return this.get(id);
  }

  async setEnabled(id: string, enabled: boolean, actor: User): Promise<ReportDeliveryItem> {
    const existing = await this.find(id);
    if (existing.enabled === enabled) return this.toItem(existing, this.clock());

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.setEnabled(tx, id, enabled);
      await this.audit.write(tx, {
        type: 'reportDelivery.toggled',
        actor,
        target: { reportDelivery: { id, name: existing.name } },
        params: { name: existing.name, state: UI_MESSAGES.notifications.ruleEnabledState(enabled) },
      });
      return { result: undefined };
    });
    return this.get(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.find(id);
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // entityId — без внешнего ключа: запись до удаления, как у правил.
      await this.audit.write(tx, {
        type: 'reportDelivery.deleted',
        actor,
        target: { reportDelivery: { id, name: existing.name } },
        params: { name: existing.name },
      });
      await this.repository.deleteById(tx, id);
      return { result: undefined };
    });
  }

  /**
   * «Отправить сейчас»: то же выполнение вне расписания, `last_run_*` не
   * меняется. Ответ — сразу (202): отчёт строится в очереди планировщика, итог —
   * в журнале отправки. Выключенную рассылку тоже можно отправить.
   */
  async runNow(id: string, actor: User): Promise<void> {
    const existing = await this.find(id);
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, {
        type: 'reportDelivery.runRequested',
        actor,
        target: { reportDelivery: { id, name: existing.name } },
        params: { name: existing.name },
      });
      return { result: undefined };
    });
    this.scheduler.runNow(id);
  }

  /** Набор существует и принадлежит оператору — иначе 404 (чужой набор не находится вовсе). */
  private async assertOwnPreset(presetId: string, actor: User): Promise<void> {
    const preset = await this.presets.findByIdForOwner(this.prisma, presetId, actor.id);
    if (!preset) throw new AppException('common.notFound');
  }

  private async find(id: string): Promise<ReportDeliveryRow> {
    const row = await this.repository.findById(this.prisma, id);
    if (!row) throw new AppException('reportDelivery.notFound');
    return row;
  }

  /**
   * Вокруг всей транзакции (PATTERNS, «Нарушение ограничений БД»): имя занято —
   * `nameTaken` с полем; набор или получатель удалены, пока открыта форма, —
   * ошибка проверки.
   */
  private async guardViolations<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'reportDelivery.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('reportDelivery.nameTaken', { name }) }, cause: error },
        );
      }
      if (isForeignKeyViolation(error)) throw new AppException('common.validation', undefined, { cause: error });
      throw error;
    }
  }

  private toItem(row: ReportDeliveryRow, now: Date): ReportDeliveryItem {
    const next = row.enabled ? nextRun(deliverySchedule(row), now, this.timeZone) : null;
    const lastRun =
      row.lastRunAt && row.lastRunStatus
        ? {
            at: row.lastRunAt.toISOString(),
            status: row.lastRunStatus as ReportDeliveryRunStatus,
            errorCode: row.lastErrorCode,
            errorMessage: runErrorMessage(row.lastErrorCode),
          }
        : null;
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      preset: { id: row.preset.id, name: row.preset.name, reportType: row.preset.reportType as ReportType },
      owner: { id: row.preset.owner.id, name: row.preset.owner.displayName },
      frequency: row.frequency as ReportDeliveryFrequency,
      weekdays: row.weekdays.map(({ weekday }) => weekday).sort((a, b) => a - b),
      dayOfMonth: row.dayOfMonth,
      time: reportDeliveryTime(row.timeMinute),
      format: row.format as ReportDeliveryFormat,
      recipients: row.recipients
        .map(({ recipient }) => ({
          id: recipient.id,
          name: recipient.name,
          channel: recipient.channel as NotificationChannel,
          status: recipient.status as NotificationRecipientStatus,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
      nextRunAt: next?.toISOString() ?? null,
      lastRun,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/**
 * Причина словами из `ERROR_CATALOG`; код, которого там нет (каталог поменялся), — без текста.
 * reports.tooLarge — с пределом PDF; лишний параметр другим шаблонам не мешает.
 */
function runErrorMessage(code: string | null): string | null {
  if (code === null || !Object.hasOwn(ERROR_CATALOG, code)) return null;
  return formatErrorMessage(code as ErrorCode, { maxRows: REPORT_PDF_MAX_ROWS });
}

/** Совпадает ли сохранённая рассылка с новой — порядок в списках не важен. */
function sameDelivery(row: ReportDeliveryRow, dto: SaveReportDeliveryDto): boolean {
  const sorted = <T extends string | number>(ids: readonly T[]) => [...ids].map(String).sort().join(',');
  return (
    row.name === dto.name &&
    row.enabled === dto.enabled &&
    row.presetId === dto.presetId &&
    row.frequency === dto.frequency &&
    row.timeMinute === dto.timeMinute &&
    row.dayOfMonth === dto.dayOfMonth &&
    row.format === dto.format &&
    sorted(row.weekdays.map((item) => item.weekday)) === sorted(dto.weekdays) &&
    sorted(row.recipients.map((item) => item.recipient.id)) === sorted(dto.recipientIds)
  );
}
