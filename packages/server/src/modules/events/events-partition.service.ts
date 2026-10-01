import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { JournalEventType } from '@reflex/shared';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { PrismaService } from '../../database/prisma.service';
import { AuditWriter } from '../audit/audit.writer';
import {
  ACCESS_EVENTS_RETENTION_DAYS,
  EVENTS_PARTITION_LOOKAHEAD_MONTHS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_RETENTION_DAYS,
} from './events-partition.constants';

/**
 * Реестр партиционированных таблиц (шаг 98): таблица → событие аудита её
 * ротации. Имя таблицы попадает в текст DDL как идентификатор, поэтому
 * приходит только отсюда — белый список, а не строка от вызывающего.
 */
const PARTITIONED_TABLES = {
  events: 'system.eventsRotated',
  access_events: 'system.accessEventsRotated',
} as const satisfies Record<string, JournalEventType>;

export type PartitionedTable = keyof typeof PARTITIONED_TABLES;

const TABLES = Object.keys(PARTITIONED_TABLES) as PartitionedTable[];

/** Имя партиции для первого числа месяца, например events_2026_09. */
export function partitionName(table: PartitionedTable, monthStart: Date): string {
  const year = monthStart.getUTCFullYear();
  const month = String(monthStart.getUTCMonth() + 1).padStart(2, '0');
  return `${table}_${year}_${month}`;
}

/**
 * Первое число месяца (UTC), которому принадлежит `date`. Месяц — по UTC,
 * а не по поясу процесса: occurred_at хранит UTC, и граница партиции —
 * полночь UTC (проверяется тестом с TZ=Europe/Minsk).
 */
function monthStartOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function addMonths(monthStart: Date, count: number): Date {
  return new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + count, 1));
}

/**
 * Поддерживает помесячные партиции `events` (шаг 42, ADR-0008) и
 * `access_events` (шаг 98, ADR-0015) по occurred_at.
 *
 * Две обязанности одного таймера, не двух:
 *   - создать партиции на EVENTS_PARTITION_LOOKAHEAD_MONTHS месяцев вперёд —
 *     без этого вставка события в дату без партиции падает, то есть
 *     проходная перестаёт пускать людей в полночь 1-го числа;
 *   - удалить партиции старше срока хранения через DROP TABLE, а не
 *     DELETE (запрет №4 в CLAUDE.md, арифметика записи на SD — ADR-0008).
 *     Срок 0 — бессрочно: у access_events по умолчанию так (требование Т10).
 *
 * Разнести на два таймера смысла нет: обе операции — DDL раз в сутки,
 * второй таймер добавил бы только ещё один OnModuleInit/OnModuleDestroy
 * без выигрыша (в отличие от OutboxDispatcher, где polling и cleanup
 * работают с разной частотой — 500 мс против минуты).
 *
 * Третья обязанность — по требованию: партиции прошлых месяцев для догона
 * событий устройства после долгого офлайна (ensurePartitionsFor).
 */
@Injectable()
export class EventsPartitionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsPartitionService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  /** A timer-started maintain() in flight — onModuleDestroy waits for it (see BackgroundWork). */
  private readonly work = new BackgroundWork();
  /**
   * Весь DDL сервиса идёт по одному: суточное обслуживание и догон нескольких
   * устройств могут захотеть одну и ту же партицию одновременно, а
   * CREATE TABLE IF NOT EXISTS от гонки двух сессий не защищает (вторая
   * падает на уникальности каталога). Сервер один (Pi), поэтому хватает
   * очереди в процессе, без advisory-блокировки в БД.
   */
  private ddlQueue: Promise<unknown> = Promise.resolve();
  private readonly retentionDays: Readonly<Record<PartitionedTable, number>>;
  /**
   * Конец последнего месяца, партиции до которого гарантированно созданы
   * последним успешным обслуживанием; для health (шаг 125). В памяти: каталог
   * не читается на каждый запрос health, а сбой обслуживания виден сам —
   * запас тает с календарём.
   */
  private readonly coveredUntil = new Map<PartitionedTable, Date>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    private readonly audit: AuditWriter,
    @Inject(OUTBOX_POKER) private readonly outboxPoker: OutboxPoker,
    @Inject(EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS) private readonly intervalMs: number,
    @Inject(EVENTS_RETENTION_DAYS) eventsRetentionDays: number,
    @Inject(ACCESS_EVENTS_RETENTION_DAYS) accessEventsRetentionDays: number,
  ) {
    this.retentionDays = { events: eventsRetentionDays, access_events: accessEventsRetentionDays };
  }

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
   * Создаёт недостающие партиции вперёд и удаляет устаревшие — у каждой
   * таблицы реестра отдельно: сбой одной не оставляет другую без партиций.
   *
   * Публичный: интеграционные тесты вызывают его напрямую, тот же приём,
   * что у OutboxDispatcher.cleanup() — не ждать реальные сутки таймера.
   */
  async maintain(): Promise<void> {
    for (const table of TABLES) {
      try {
        await this.serialized(() => this.ensureUpcomingPartitions(table));
        await this.dropExpiredPartitions(table);
      } catch (error) {
        this.logger.error(
          `Partition maintenance failed for ${table}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  /**
   * Гарантирует партиции под месяцы (UTC) всех переданных дат — в том числе
   * прошлые: терминал, пролежавший офлайн дольше запаса вперёд, при догоне
   * отдаёт события месяцев, партиций которых нет (сервер в те месяцы тоже
   * стоял и вперёд их не создал). Существующие не трогаются: обычный вызов
   * DDL не делает вовсе, только одно чтение каталога.
   *
   * Вызывать **до** транзакции, которая вставляет строки: создание партиции
   * берёт на родителе исключительную блокировку, и держать её до конца
   * транзакции страницы — значит остановить чтение журнала проходов.
   */
  async ensurePartitionsFor(table: PartitionedTable, dates: readonly Date[]): Promise<void> {
    const months = new Map<number, Date>();
    for (const date of dates) {
      const start = monthStartOf(date);
      months.set(start.getTime(), start);
    }
    if (months.size === 0) return;

    await this.serialized(async () => {
      const existing = new Set((await this.listPartitions(table)).map((partition) => partition.name));
      for (const start of months.values()) {
        if (!existing.has(partitionName(table, start))) await this.createPartition(table, start);
      }
    });
  }

  /**
   * Начало самой старой партиции таблицы (UTC); `null` — партиций нет.
   * Приём событий устройства (шаг 100) считает время раньше этого
   * неправдоподобным: тогда системы на объекте ещё не было. Партиции
   * помесячные, поэтому начало — верхняя граница минус месяц.
   */
  async oldestPartitionStart(table: PartitionedTable): Promise<Date | null> {
    const partitions = await this.listPartitions(table);
    if (partitions.length === 0) return null;
    const oldestUpper = partitions.reduce((min, p) => (p.upperBound < min ? p.upperBound : min), partitions[0]!.upperBound);
    return addMonths(monthStartOf(oldestUpper), -1);
  }

  /**
   * Полных месяцев после текущего (UTC), на которые партиции таблицы созданы;
   * `null` — обслуживание с запуска ещё не прошло успешно. Обычно
   * EVENTS_PARTITION_LOOKAHEAD_MONTHS; 0 — в полночь 1-го числа запись
   * событий упадёт.
   */
  monthsAhead(table: PartitionedTable, now: Date = new Date()): number | null {
    const until = this.coveredUntil.get(table);
    if (!until) return null;
    const next = addMonths(monthStartOf(now), 1);
    const months = (until.getUTCFullYear() - next.getUTCFullYear()) * 12 + (until.getUTCMonth() - next.getUTCMonth());
    return Math.max(0, months);
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.ddlQueue.then(task, task);
    this.ddlQueue = run.catch(() => undefined);
    return run;
  }

  private async ensureUpcomingPartitions(table: PartitionedTable): Promise<void> {
    const currentMonthStart = monthStartOf(new Date());
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
      await this.createPartition(table, addMonths(currentMonthStart, i));
    }
    this.coveredUntil.set(table, addMonths(currentMonthStart, EVENTS_PARTITION_LOOKAHEAD_MONTHS + 1));
  }

  private async createPartition(table: PartitionedTable, from: Date): Promise<void> {
    const to = addMonths(from, 1);
    // $executeRawUnsafe, а не тегированный $executeRaw + Prisma.raw():
    // имя таблицы и партиции — идентификаторы, не значения, и должны попасть
    // в текст запроса как есть. Безопасно: table — ключ белого списка
    // PARTITIONED_TABLES, имя партиции собрано здесь же из него и Date
    // (тот же приём, что и в testing/e2e-database.ts для DDL). Границы —
    // ISO с 'Z': для timestamp without time zone Postgres пояс отбрасывает,
    // остаётся полночь UTC при любом поясе сессии. IF NOT EXISTS —
    // идемпотентно на каждый тик: обычный случай "партиция уже создана
    // в прошлый раз" не должен ничего писать.
    await this.prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${partitionName(table, from)}" PARTITION OF "${table}" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
  }

  /**
   * Партиции таблицы с верхней границей.
   *
   * Родитель ищется по имени + current_schema(), а не '<table>'::regclass:
   * regclass резолвится по search_path в момент планирования запроса,
   * и в изолированной тестовой схеме (testing/e2e-database.ts, схема
   * на файл) это один раз привело к попаданию в чужую (public) events —
   * там же лежит "боевая" таблица сервера, запущенного для другого теста.
   * current_schema() — то же значение, что реально видит эта сессия.
   * Имя таблицы здесь — параметр запроса, а не текст.
   *
   * Верхняя граница вынимается через split_part по одинарной кавычке,
   * а не regexp_match: pg_get_expr отдаёт текст вида
   * "FOR VALUES FROM ('2026-09-01 00:00:00') TO ('2026-10-01 00:00:00')",
   * где 4-й фрагмент между кавычками — искомая дата. regexp_match
   * с классом \( \) здесь ломался в JS template literal — обратный слеш
   * перед скобкой не валидный JS-escape и молча терялся при сборке
   * строки запроса, отчего regex переставал матчить и upperBound
   * приходил NULL (в фильтре ниже это выглядело как "все партиции
   * устарели" — снесло партиции текущего месяца при первом же тесте).
   */
  private listPartitions(table: PartitionedTable): Promise<Array<{ name: string; upperBound: Date }>> {
    return this.prisma.$queryRaw<Array<{ name: string; upperBound: Date }>>`
      SELECT
        c.relname AS name,
        split_part(pg_get_expr(c.relpartbound, c.oid), chr(39), 4)::timestamp AS "upperBound"
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = ${table} AND n.nspname = current_schema()
    `;
  }

  private async dropExpiredPartitions(table: PartitionedTable): Promise<void> {
    const retentionDays = this.retentionDays[table];
    // 0 — бессрочно (ACCESS_EVENTS_RETENTION_DAYS по умолчанию): порог
    // «сейчас» снёс бы все прошлые месяцы.
    if (retentionDays <= 0) return;
    const threshold = new Date(Date.now() - retentionDays * 24 * 60 * 60_000);

    const dropped = await this.serialized(async () => {
      const partitions = await this.listPartitions(table);
      const expired = partitions.filter((partition) => partition.upperBound <= threshold);
      // DROP каждой партиции — отдельная короткая транзакция, а не одна
      // общая на все сразу: партиций мало (единицы в год), а держать DDL-лок
      // на таблице дольше необходимого — риск для параллельно идущей записи
      // событий с проходной.
      for (const partition of expired) {
        // Ротация — DROP PARTITION, не DELETE (запрет №4 CLAUDE.md):
        // удаление файла партиции вместо построчной записи в WAL.
        await this.prisma.$executeRawUnsafe(`DROP TABLE "${partition.name}"`);
      }
      return expired.length;
    });
    if (dropped === 0) return;

    await withDomainEvents(this.prisma, this.domainEvents, this.outboxPoker, async (tx) => {
      await this.audit.write(tx, {
        type: PARTITIONED_TABLES[table],
        actor: null,
        affectedCount: dropped,
        params: { count: dropped },
      });
      return { result: undefined };
    });
  }
}
