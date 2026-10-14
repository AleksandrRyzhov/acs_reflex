import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  dateOnlyToDots,
  FIXED_RU_HOLIDAYS,
  fixedHolidayDate,
  WORK_TIME_MESSAGES,
  type HolidayItem,
  type HolidayKind,
  type SaveHolidayDto,
} from '@reflex/shared';
import type { Holiday, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { fromDbDate } from '../../common/time/date-only';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import { HolidaysRepository } from './holidays.repository';

/**
 * Производственный календарь объекта (шаг 149, ADR-0031, п. 3). Заполняет
 * оператор; из кода — только неизменные праздники РФ по кнопке.
 */
@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: HolidaysRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async listYear(year: number): Promise<HolidayItem[]> {
    const rows = await this.repository.findBetween(this.prisma, yearStart(year), yearEnd(year));
    return rows.map(toHolidayItem);
  }

  /** Вставка или замена дня. Без изменений — без записи и события: лишняя запись на SD-карту. */
  async save(date: string, dto: SaveHolidayDto, actor: User): Promise<HolidayItem> {
    const existing = await this.repository.findByDate(this.prisma, date);
    if (
      existing &&
      existing.kind === dto.kind &&
      existing.name === dto.name &&
      existing.replacesWeekday === dto.replacesWeekday
    ) {
      return toHolidayItem(existing);
    }

    const saved = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const holiday = await this.repository.upsert(tx, date, dto);

      await this.audit.write(tx, {
        type: 'holiday.saved',
        actor,
        target: { holiday: { date } },
        params: auditParams(holiday),
      });

      return { result: holiday };
    });

    return toHolidayItem(saved);
  }

  async remove(date: string, actor: User): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const deleted = await this.repository.deleteByDate(tx, date);
      if (!deleted) throw new AppException('common.notFound');

      await this.audit.write(tx, {
        type: 'holiday.deleted',
        actor,
        target: { holiday: { date } },
        params: auditParams(deleted),
      });

      return { result: undefined };
    });
  }

  /**
   * Неизменные праздники РФ года — только недостающие: дата, которую
   * оператор уже внёс (перенос, свой праздник), не трогается. Ничего не
   * добавилось — ни записи в журнал, ни события.
   */
  async addFixed(year: number, actor: User): Promise<{ added: number }> {
    const rows = FIXED_RU_HOLIDAYS.map((monthDay) => ({
      date: fixedHolidayDate(year, monthDay),
      kind: 'holiday' satisfies HolidayKind,
      replacesWeekday: null,
      name: WORK_TIME_MESSAGES.fixedHolidays[monthDay],
    }));

    const added = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const count = await this.repository.createMissing(tx, rows);
      if (count > 0) {
        await this.audit.write(tx, {
          type: 'holiday.fixedAdded',
          actor,
          params: { year, count },
          affectedCount: count,
        });
      }
      return { result: count };
    });

    return { added };
  }
}

function yearStart(year: number): string {
  return fixedHolidayDate(year, '01-01');
}

function yearEnd(year: number): string {
  return `${String(year).padStart(4, '0')}-12-31`;
}

function auditParams(holiday: Pick<Holiday, 'date' | 'kind' | 'name'>) {
  return {
    date: dateOnlyToDots(fromDbDate(holiday.date)!),
    kind: WORK_TIME_MESSAGES.holidayKinds[holiday.kind as HolidayKind],
    name: holiday.name,
  };
}

function toHolidayItem(holiday: Holiday): HolidayItem {
  return {
    date: fromDbDate(holiday.date)!,
    // Значения ограничены CHECK в БД — приведение к литералу безопасно.
    kind: holiday.kind as HolidayKind,
    replacesWeekday: holiday.replacesWeekday,
    name: holiday.name,
  };
}
