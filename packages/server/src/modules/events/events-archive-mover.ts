import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppException, archiveMonthStart, UI_MESSAGES, type JournalEventType } from '@reflex/shared';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { isLockTimeout } from '../../common/database/prisma-errors';
import { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { AuditWriter, type AuditActor } from '../audit/audit.writer';
import { EventsArchiveState } from './events-archive-state';
import { EventsPartitionService, partitionName } from './events-partition.service';
import { listJournalPartitions, type JournalTable } from './events-partitions.catalog';

/** Токен DI настроек переноса — тест укорачивает ожидание блокировки и паузу между попытками. */
export const EVENTS_ARCHIVE_MOVE_OPTIONS = 'EVENTS_ARCHIVE_MOVE_OPTIONS';

export type EventsArchiveMoveOptions = {
  /** `SET LOCAL lock_timeout`: дольше перенос не ждёт блокировку журнала (ADR-0047, п. 10). */
  lockTimeoutMs: number;
  /** Пауза перед следующей попыткой после `lock_timeout`. */
  retryDelayMs: number;
  /** Всего попыток, затем `storage.archiveLockTimeout`. */
  attempts: number;
};

/** ADR-0047, п. 10: 3 с на блокировку, повтор до 5 раз через 10 с. */
export const DEFAULT_EVENTS_ARCHIVE_MOVE_OPTIONS: EventsArchiveMoveOptions = {
  lockTimeoutMs: 3_000,
  retryDelayMs: 10_000,
  attempts: 5,
};

type Direction = { from: JournalTable; to: JournalTable; audit: JournalEventType };

const ARCHIVE: Direction = { from: 'events', to: 'events_archive', audit: 'journal.monthArchived' };
const RESTORE: Direction = { from: 'events_archive', to: 'events', audit: 'journal.monthRestored' };

/**
 * Перенос одного месяца журнала между `events` и `events_archive` (шаг 235,
 * ADR-0047, п. 8–10): партиция открепляется от одной таблицы и прикрепляется к
 * другой. Это запись в каталог, а не в данные: ни одна строка журнала не
 * переписывается и не удаляется (запрет №4), карта не изнашивается.
 *
 * Порядок месяцев («самые старые подряд», п. 11) — забота задачи
 * (`EventsArchiveJobs`); здесь — один месяц, атомарно, вместе с аудитом.
 */
@Injectable()
export class EventsArchiveMover {
  private readonly logger = new Logger(EventsArchiveMover.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly partitions: EventsPartitionService,
    private readonly state: EventsArchiveState,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(EVENTS_ARCHIVE_MOVE_OPTIONS) private readonly options: EventsArchiveMoveOptions,
  ) {}

  /** Месяц `ГГГГ-ММ` из `events` в `events_archive`. */
  archiveMonth(month: string, actor: AuditActor): Promise<void> {
    return this.move(month, ARCHIVE, actor);
  }

  /** Месяц `ГГГГ-ММ` из `events_archive` обратно в `events`. */
  restoreMonth(month: string, actor: AuditActor): Promise<void> {
    return this.move(month, RESTORE, actor);
  }

  private async move(month: string, direction: Direction, actor: AuditActor): Promise<void> {
    const from = archiveMonthStart(month);
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const partition = await this.findPartition(direction.from, partitionName(from));

    // CHECK границ — до транзакции и мимо очереди DDL: проверка читает месяц
    // (секунды), но не мешает записи и чтению журнала, а создание партиций для
    // приёма событий ждать её не должно (ADR-0047, п. 9). Уже проверенный — ничего.
    await this.partitions.ensureBoundsConstraint(partition);
    const estimatedRows = await this.estimatedRows(partition);

    for (let attempt = 1; ; attempt++) {
      try {
        await this.partitions.serialized(() => this.moveInTransaction(partition, from, to, direction, actor, month, estimatedRows));
        break;
      } catch (error) {
        if (!isLockTimeout(error)) throw error;
        if (attempt >= this.options.attempts) {
          throw new AppException('storage.archiveLockTimeout', { month }, { cause: error });
        }
        this.logger.warn(`Journal is locked, moving ${partition} again in ${this.options.retryDelayMs} ms (attempt ${attempt})`);
        await new Promise((resolve) => setTimeout(resolve, this.options.retryDelayMs));
      }
    }

    await this.state.refresh();
  }

  /**
   * Одна транзакция: `lock_timeout`, `DETACH`, `ATTACH`, аудит. `DETACH` берёт
   * `ACCESS EXCLUSIVE` на родителе — дольше `lock_timeout` журнал и приём событий
   * за переносом не стоят. Сбой любого шага откатывает и перенос, и запись аудита.
   */
  private async moveInTransaction(
    partition: string,
    from: Date,
    to: Date,
    direction: Direction,
    actor: AuditActor,
    month: string,
    estimatedRows: number,
  ): Promise<void> {
    await withDomainEvents(
      this.prisma,
      this.domainEvents,
      this.outbox,
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${Math.trunc(this.options.lockTimeoutMs)}ms'`);
        await this.detachPartition(tx, direction.from, partition);
        await this.attachPartition(tx, direction.to, partition, from, to);
        await this.audit.write(tx, {
          type: direction.audit,
          actor,
          params: { month: UI_MESSAGES.system.archiveMonthName(month), estimatedRows },
        });
        return { result: undefined };
      },
      // Ожидание блокировки входит в транзакцию — предел Prisma с запасом над ним.
      { timeout: this.options.lockTimeoutMs + 10_000 },
    );
  }

  // Имена таблиц — из белого списка JOURNAL_TABLES, имя партиции — из каталога,
  // границы — Date.toISOString(), как в createPartition: строк от клиента в DDL нет.
  private async detachPartition(tx: TransactionClient, table: JournalTable, partition: string): Promise<void> {
    await tx.$executeRawUnsafe(`ALTER TABLE "${table}" DETACH PARTITION "${partition}"`);
  }

  private async attachPartition(tx: TransactionClient, table: JournalTable, partition: string, from: Date, to: Date): Promise<void> {
    await tx.$executeRawUnsafe(
      `ALTER TABLE "${table}" ATTACH PARTITION "${partition}" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
  }

  private async findPartition(table: JournalTable, name: string): Promise<string> {
    const found = (await listJournalPartitions(this.prisma, table)).find((partition) => partition.name === name);
    if (found === undefined) throw new Error(`Journal partition ${name} is not attached to ${table}`);
    return found.name;
  }

  /** Оценка строк месяца (`reltuples`): `count(*)` по месяцу на Pi — секунды чтения карты. */
  private async estimatedRows(partition: string): Promise<number> {
    const [row] = await this.prisma.$queryRaw<Array<{ reltuples: number }>>`
      SELECT c.reltuples::float8 AS reltuples
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = ${partition} AND n.nspname = current_schema()
    `;
    return Math.max(0, Math.round(row?.reltuples ?? 0));
  }
}
