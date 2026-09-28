import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import {
  EVENTS_PARTITION_LOOKAHEAD_MONTHS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_RETENTION_DAYS,
} from './events-partition.constants';

/** Имя партиции для первого числа месяца, например events_2026_09. */
function partitionName(monthStart: Date): string {
  const year = monthStart.getUTCFullYear();
  const month = String(monthStart.getUTCMonth() + 1).padStart(2, '0');
  return `events_${year}_${month}`;
}

/** Первое число месяца (UTC), которому принадлежит `date`. */
function monthStartOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function addMonths(monthStart: Date, count: number): Date {
  return new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + count, 1));
}

/**
 * Поддерживает партиции таблицы `events` по occurred_at (шаг 42, ADR-0008).
 *
 * Две обязанности одного таймера, не двух:
 *   - создать партиции на EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев вперёд —
 *     без этого вставка события в дату без партиции падает, то есть
 *     проходная перестаёт пускать людей в полночь 1-го числа;
 *   - удалить партиции старше срока хранения через DROP TABLE, а не
 *     DELETE (запрет №4 в CLAUDE.md, арифметика записи на SD — ADR-0008).
 *
 * Разнести на два таймера смысла нет: обе операции — DDL раз в сутки,
 * второй таймер добавил бы только ещё один OnModuleInit/OnModuleDestroy
 * без выигрыша (в отличие от OutboxDispatcher, где polling и cleanup
 * работают с разной частотой — 500 мс против минуты).
 */
@Injectable()
export class EventsPartitionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsPartitionService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  /** A timer-started maintain() in flight — onModuleDestroy waits for it (see BackgroundWork). */
  private readonly work = new BackgroundWork();

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    private readonly audit: AuditWriter,
    @Inject(OUTBOX_POKER) private readonly outboxPoker: OutboxPoker,
    @Inject(EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS) private readonly intervalMs: number,
    @Inject(EVENTS_RETENTION_DAYS) private readonly retentionDays: number,
  ) {}

  async onModuleInit(): Promise<void> {
    // Партиции нужны сразу при старте, не только через сутки первым
    // тиком таймера — иначе сервер, поднятый впритык к 1-му числу,
    // мог бы обнаружить недостающую партицию раньше первого maintain().
    await this.maintain();
    this.timer = setInterval(() => void this.work.run(() => this.maintain()), this.intervalMs);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    // Дождаться начатого по таймеру обслуживания: иначе его следующий запрос
    // уйдёт уже после закрытия приложения.
    await this.work.stop();
  }

  /**
   * Создаёт недостающие партиции вперёд и удаляет устаревшие.
   *
   * Публичный: интеграционные тесты вызывают его напрямую, тот же приём,
   * что у OutboxDispatcher.cleanup() — не ждать реальные сутки таймера.
   */
  async maintain(): Promise<void> {
    try {
      await this.ensureUpcomingPartitions();
      await this.dropExpiredPartitions();
    } catch (error) {
      this.logger.error(
        'Обслуживание партиций events упало',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async ensureUpcomingPartitions(): Promise<void> {
    const currentMonthStart = monthStartOf(new Date());

    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
      const from = addMonths(currentMonthStart, i);
      const to = addMonths(currentMonthStart, i + 1);
      const name = partitionName(from);

      // $executeRawUnsafe, а не тегированный $executeRaw + Prisma.raw():
      // имя партиции — идентификатор, не значение, и должно попасть
      // в текст запроса как есть. Безопасно, потому что name собран
      // здесь же из Date, не из пользовательского ввода (тот же приём,
      // что и в testing/e2e-database.ts для DDL). IF NOT EXISTS —
      // идемпотентно на каждый тик: обычный случай "партиция уже
      // создана в прошлый раз" не должен ничего писать.
      await this.prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "${name}" PARTITION OF "events" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
      );
    }
  }

  private async dropExpiredPartitions(): Promise<void> {
    const threshold = new Date(Date.now() - this.retentionDays * 24 * 60 * 60_000);

    // Родитель ищется по имени + current_schema(), а не 'events'::regclass:
    // regclass резолвится по search_path в момент планирования запроса,
    // и в изолированной тестовой схеме (testing/e2e-database.ts, схема
    // на файл) это один раз привело к попаданию в чужую (public) events —
    // там же лежит "боевая" таблица сервера, запущенного для другого теста.
    // current_schema() — то же значение, что реально видит эта сессия.
    //
    // Верхняя граница вынимается через split_part по одинарной кавычке,
    // а не regexp_match: pg_get_expr отдаёт текст вида
    // "FOR VALUES FROM ('2026-09-01 00:00:00') TO ('2026-10-01 00:00:00')",
    // где 4-й фрагмент между кавычками — искомая дата. regexp_match
    // с классом \( \) здесь ломался в JS template literal — обратный слеш
    // перед скобкой не валидный JS-escape и молча терялся при сборке
    // строки запроса, отчего regex переставал матчить и upperBound
    // приходил NULL (в фильтре ниже это выглядело как "все партиции
    // устарели" — снесло партиции текущего месяца при первом же тесте).
    const partitions = await this.prisma.$queryRaw<Array<{ name: string; upperBound: Date }>>`
      SELECT
        c.relname AS name,
        split_part(pg_get_expr(c.relpartbound, c.oid), chr(39), 4)::timestamp AS "upperBound"
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = 'events' AND n.nspname = current_schema()
    `;

    const expired = partitions.filter((partition) => partition.upperBound <= threshold);
    if (expired.length === 0) return;

    // DROP каждой партиции — отдельная короткая транзакция, а не одна
    // общая на все сразу: партиций мало (единицы в год), а держать DDL-лок
    // на events дольше необходимого — риск для параллельно идущей записи
    // событий с проходной.
    for (const partition of expired) {
      // Ротация — DROP PARTITION, не DELETE (запрет №4 CLAUDE.md):
      // удаление файла партиции вместо построчной записи в WAL.
      await this.prisma.$executeRawUnsafe(`DROP TABLE "${partition.name}"`);
    }

    await withDomainEvents(this.prisma, this.domainEvents, this.outboxPoker, async (tx) => {
      await this.audit.write(tx, {
        type: 'system.eventsRotated',
        actor: null,
        affectedCount: expired.length,
        params: { count: expired.length },
      });
      return { result: undefined };
    });
  }
}
