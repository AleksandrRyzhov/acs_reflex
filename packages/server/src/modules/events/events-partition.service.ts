import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { PrismaService } from '../../database/prisma.service';
import {
  EVENTS_PARTITION_LOOKAHEAD_MONTHS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_WATCH_INTERVAL_MS,
} from './events-partition.constants';

/**
 * Партиционированная таблица (ADR-0008) — с ADR-0023 одна: единый журнал.
 * Имя попадает в текст DDL как идентификатор, поэтому — константа, а не
 * строка от вызывающего.
 */
const TABLE = 'events';

/** Имя партиции для первого числа месяца, например events_2026_09. */
export function partitionName(monthStart: Date): string {
  const year = monthStart.getUTCFullYear();
  const month = String(monthStart.getUTCMonth() + 1).padStart(2, '0');
  return `${TABLE}_${year}_${month}`;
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
 * Поддерживает помесячные партиции журнала `events` по occurred_at (шаг 42,
 * ADR-0008; с ADR-0023 в нём и события терминала).
 *
 * Таймер раз в сутки создаёт партиции на EVENTS_PARTITION_LOOKAHEAD_MONTHS
 * месяцев вперёд — без этого вставка события в дату без партиции падает, то
 * есть проходная перестаёт писать журнал в полночь 1-го числа. Раз в минуту —
 * проверка запаса в памяти (`checkCoverage`): прыжок часов вперёд не ждёт
 * суточного тика. Удаления партиций нет: журнал бессрочный (ADR-0023, п. 7).
 *
 * По требованию — партиции прошлых месяцев для догона событий устройства
 * после долгого офлайна (ensurePartitionsFor).
 */
@Injectable()
export class EventsPartitionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsPartitionService.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private watchTimer: ReturnType<typeof setInterval> | undefined;
  /** Обслуживание по проверке запаса уже идёт — следующая проверка его не дублирует. */
  private coverageRun: Promise<void> | null = null;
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
  /**
   * Конец последнего месяца, партиции до которого гарантированно созданы
   * последним успешным обслуживанием; для health (шаг 125). В памяти: каталог
   * не читается на каждый запрос health, а сбой обслуживания виден сам —
   * запас тает с календарём.
   */
  private coveredUntil: Date | null = null;
  /**
   * Партиции, о которых сервис знает, что они есть (создал или видел в
   * каталоге). Проверка запаса смотрит сюда: часы, ушедшие назад в месяц без
   * партиции, `coveredUntil` не заметит — он далеко впереди.
   */
  private readonly knownPartitions = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS) private readonly intervalMs: number,
  ) {}

  async onModuleInit(): Promise<void> {
    // Партиции нужны сразу при старте, не только через сутки первым
    // тиком таймера — иначе сервер, поднятый впритык к 1-му числу,
    // мог бы обнаружить недостающую партицию раньше первого maintain().
    await this.maintain();
    this.timer = setInterval(() => void this.work.run(() => this.maintain()), this.intervalMs);
    this.watchTimer = setInterval(() => void this.checkCoverage(), EVENTS_PARTITION_WATCH_INTERVAL_MS);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    // Дождаться начатого по таймеру обслуживания: иначе его следующий запрос
    // уйдёт уже после закрытия приложения.
    await this.work.stop();
  }

  /**
   * Создаёт недостающие партиции вперёд.
   *
   * Публичный: интеграционные тесты вызывают его напрямую, тот же приём,
   * что у OutboxDispatcher.cleanup() — не ждать реальные сутки таймера.
   */
  async maintain(now: Date = new Date()): Promise<void> {
    try {
      await this.serialized(() => this.ensureUpcomingPartitions(now));
    } catch (error) {
      this.logger.error('Partition maintenance failed', error instanceof Error ? error.stack : String(error));
    }
  }

  /**
   * Запас меньше положенного — обслуживание сейчас, а не на суточном тике:
   * наступил новый месяц, часы прыгнули вперёд (Pi без RTC после NTP) или
   * назад в месяц без партиции, прошлое обслуживание не удалось. Сама
   * проверка — в памяти, без запроса к БД. Возвращает начатое обслуживание;
   * `undefined` — запаса хватает.
   */
  checkCoverage(now: Date = new Date()): Promise<void> | undefined {
    const ahead = this.monthsAhead(now);
    const currentKnown = this.knownPartitions.has(partitionName(monthStartOf(now)));
    if (currentKnown && ahead !== null && ahead >= EVENTS_PARTITION_LOOKAHEAD_MONTHS) return undefined;
    if (this.coverageRun) return this.coverageRun;
    const run = this.work.run(() => this.maintain(now));
    if (!run) return undefined;
    this.coverageRun = run.finally(() => {
      this.coverageRun = null;
    });
    return this.coverageRun;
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
   * транзакции страницы — значит остановить чтение журнала.
   */
  async ensurePartitionsFor(dates: readonly Date[]): Promise<void> {
    const months = new Map<number, Date>();
    for (const date of dates) {
      const start = monthStartOf(date);
      months.set(start.getTime(), start);
    }
    if (months.size === 0) return;

    await this.serialized(async () => {
      const existing = new Set((await this.listPartitions()).map((partition) => partition.name));
      for (const name of existing) this.knownPartitions.add(name);
      for (const start of months.values()) {
        if (!existing.has(partitionName(start))) await this.createPartition(start);
      }
    });
  }

  /**
   * Начало самой старой партиции (UTC); `null` — партиций нет.
   * Приём событий устройства (шаг 100) считает время раньше этого
   * неправдоподобным: тогда системы на объекте ещё не было. Партиции
   * помесячные, поэтому начало — верхняя граница минус месяц.
   */
  async oldestPartitionStart(): Promise<Date | null> {
    const partitions = await this.listPartitions();
    if (partitions.length === 0) return null;
    const oldestUpper = partitions.reduce((min, p) => (p.upperBound < min ? p.upperBound : min), partitions[0]!.upperBound);
    return addMonths(monthStartOf(oldestUpper), -1);
  }

  /**
   * Полных месяцев после текущего (UTC), на которые партиции созданы;
   * `null` — обслуживание с запуска ещё не прошло успешно. Обычно
   * EVENTS_PARTITION_LOOKAHEAD_MONTHS; 0 — в полночь 1-го числа запись
   * событий упадёт.
   */
  monthsAhead(now: Date = new Date()): number | null {
    const until = this.coveredUntil;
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

  private async ensureUpcomingPartitions(now: Date): Promise<void> {
    const currentMonthStart = monthStartOf(now);
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
      await this.createPartition(addMonths(currentMonthStart, i));
    }
    this.coveredUntil = addMonths(currentMonthStart, EVENTS_PARTITION_LOOKAHEAD_MONTHS + 1);
  }

  private async createPartition(from: Date): Promise<void> {
    const to = addMonths(from, 1);
    // $executeRawUnsafe, а не тегированный $executeRaw + Prisma.raw():
    // имя таблицы и партиции — идентификаторы, не значения, и должны попасть
    // в текст запроса как есть. Безопасно: TABLE — константа, имя партиции
    // собрано здесь же из неё и Date (тот же приём, что и в
    // testing/e2e-database.ts для DDL). Границы — ISO с 'Z': для timestamp
    // without time zone Postgres пояс отбрасывает, остаётся полночь UTC при
    // любом поясе сессии. IF NOT EXISTS — идемпотентно на каждый тик: обычный
    // случай "партиция уже создана в прошлый раз" не должен ничего писать.
    await this.prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${partitionName(from)}" PARTITION OF "${TABLE}" FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
    this.knownPartitions.add(partitionName(from));
  }

  /**
   * Партиции с верхней границей.
   *
   * Родитель ищется по имени + current_schema(), а не 'events'::regclass:
   * regclass резолвится по search_path в момент планирования запроса,
   * и в изолированной тестовой схеме (testing/e2e-database.ts, схема
   * на файл) это один раз привело к попаданию в чужую (public) events —
   * там же лежит "боевая" таблица сервера, запущенного для другого теста.
   * current_schema() — то же значение, что реально видит эта сессия.
   *
   * Верхняя граница вынимается через split_part по одинарной кавычке,
   * а не regexp_match: pg_get_expr отдаёт текст вида
   * "FOR VALUES FROM ('2026-09-01 00:00:00') TO ('2026-10-01 00:00:00')",
   * где 4-й фрагмент между кавычками — искомая дата. regexp_match
   * с классом \( \) здесь ломался в JS template literal — обратный слеш
   * перед скобкой не валидный JS-escape и молча терялся при сборке
   * строки запроса, отчего regex переставал матчить и upperBound
   * приходил NULL (ADR-0008, «Что делать разработчику»).
   */
  private listPartitions(): Promise<Array<{ name: string; upperBound: Date }>> {
    return this.prisma.$queryRaw<Array<{ name: string; upperBound: Date }>>`
      SELECT
        c.relname AS name,
        split_part(pg_get_expr(c.relpartbound, c.oid), chr(39), 4)::timestamp AS "upperBound"
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = ${TABLE} AND n.nspname = current_schema()
    `;
  }
}
