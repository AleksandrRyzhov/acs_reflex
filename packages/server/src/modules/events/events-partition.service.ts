import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { PrismaService } from '../../database/prisma.service';
import { EventsArchiveState } from './events-archive-state';
import { listJournalPartitions, type JournalPartition, type JournalTable } from './events-partitions.catalog';
import {
  EVENTS_PARTITION_LOOKAHEAD_MONTHS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_WATCH_INTERVAL_MS,
} from './events-partition.constants';

/**
 * Имя партиции для первого числа месяца, например events_2026_09. Не зависит
 * от родителя (шаг 234, ADR-0047, п. 8): месяц переходит из `events` в
 * `events_archive` и обратно без переименования таблицы.
 */
export function partitionName(monthStart: Date): string {
  const year = monthStart.getUTCFullYear();
  const month = String(monthStart.getUTCMonth() + 1).padStart(2, '0');
  return `events_${year}_${month}`;
}

/** Имя партиции журнала — единственный вид идентификатора, который попадает в DDL от вызывающего. */
const PARTITION_NAME = /^events_(\d{4})_(\d{2})$/;

/** Имя CHECK границ месяца партиции (ADR-0047, п. 9). */
export function boundsConstraintName(partition: string): string {
  return `${partition}_bounds`;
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
    private readonly archive: EventsArchiveState,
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
   *
   * Месяц раньше границы архива создаётся в `events_archive` (шаг 234,
   * ADR-0047, п. 13): туда же приём положит его поздние события. Каталог
   * читается по обеим таблицам — тем же чтением обновляется и граница.
   */
  async ensurePartitionsFor(dates: readonly Date[]): Promise<void> {
    const months = new Map<number, Date>();
    for (const date of dates) {
      const start = monthStartOf(date);
      months.set(start.getTime(), start);
    }
    if (months.size === 0) return;

    await this.serialized(async () => {
      const current = await this.listPartitions('events');
      const archived = await this.listPartitions('events_archive');
      this.archive.apply(archived);
      for (const partition of current) this.knownPartitions.add(partition.name);
      // Имена партиций у двух таблиц общие: месяц, который уже в архиве, второй раз не создаётся.
      const existing = new Set([...current, ...archived].map((partition) => partition.name));
      for (const start of months.values()) {
        if (!existing.has(partitionName(start))) await this.createPartition(this.archive.tableFor(start), start);
      }
    });
  }

  /**
   * Начало самой старой партиции (UTC); `null` — партиций нет.
   * Приём событий устройства (шаг 100) считает время раньше этого
   * неправдоподобным: тогда системы на объекте ещё не было. Партиции
   * помесячные, поэтому начало — верхняя граница минус месяц.
   *
   * С архивом (шаг 234) — самая старая партиция обеих таблиц: месяц, ушедший в
   * архив, не делает свои поздние события «неправдоподобными».
   */
  async oldestPartitionStart(): Promise<Date | null> {
    const partitions = [...(await this.listPartitions('events')), ...(await this.listPartitions('events_archive'))];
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

  /**
   * Очередь DDL журнала: задача ждёт предыдущую. Публичная для переноса месяца
   * в архив (шаг 235, ADR-0047, п. 14): создание партиций и перенос не перемешиваются.
   */
  serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.ddlQueue.then(task, task);
    this.ddlQueue = run.catch(() => undefined);
    return run;
  }

  private async ensureUpcomingPartitions(now: Date): Promise<void> {
    const currentMonthStart = monthStartOf(now);
    for (let i = 0; i <= EVENTS_PARTITION_LOOKAHEAD_MONTHS; i++) {
      // Месяцы впереди — всегда оперативный журнал.
      await this.createPartition('events', addMonths(currentMonthStart, i));
    }
    this.coveredUntil = addMonths(currentMonthStart, EVENTS_PARTITION_LOOKAHEAD_MONTHS + 1);
  }

  /**
   * Партиция месяца в `table` — сразу с CHECK границ `"<имя>_bounds"` (ADR-0047,
   * п. 9): с ним перенос месяца между таблицами (`ATTACH`) не читает партицию.
   * У пустой таблицы CHECK мгновенный; одна команда — одна транзакция DDL.
   */
  private async createPartition(table: JournalTable, from: Date): Promise<void> {
    const to = addMonths(from, 1);
    const name = partitionName(from);
    // $executeRawUnsafe, а не тегированный $executeRaw + Prisma.raw():
    // имя таблицы и партиции — идентификаторы, не значения, и должны попасть
    // в текст запроса как есть. Безопасно: `table` — значение из белого
    // списка JOURNAL_TABLES (тип), имя партиции собрано здесь же из Date.
    // Границы — ISO с 'Z': для timestamp without time zone Postgres пояс
    // отбрасывает, остаётся полночь UTC при любом поясе сессии. IF NOT EXISTS —
    // идемпотентно на каждый тик: обычный случай "партиция уже создана в
    // прошлый раз" не должен ничего писать.
    await this.prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS "${name}" PARTITION OF "${table}" (` +
        `CONSTRAINT "${boundsConstraintName(name)}" CHECK (${boundsCheck(from, to)})` +
        `) FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`,
    );
    if (table === 'events') this.knownPartitions.add(name);
  }

  /**
   * CHECK границ месяца у существующей партиции без него (ADR-0047, п. 9) —
   * перед первым переносом месяца (шаг 235). Две команды, **вне** транзакции
   * переноса: `ADD CONSTRAINT … NOT VALID` (без чтения, короткая блокировка
   * партиции) и `VALIDATE CONSTRAINT` — читает месяц, но не мешает записи и
   * чтению журнала; чтение карту не изнашивает. CHECK уже есть и проверен —
   * ничего не делает (проверка по `pg_constraint`). Не через очередь DDL:
   * проверка месяца долгая, а создание партиций для приёма ждать её не должно.
   */
  async ensureBoundsConstraint(partition: string): Promise<void> {
    const match = PARTITION_NAME.exec(partition);
    const from = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)) : null;
    // Имя попадает в DDL: только «events_ГГГГ_ММ», собранное обратно из своей даты.
    if (from === null || partitionName(from) !== partition) throw new Error(`Not a journal partition name: ${partition}`);
    const constraint = boundsConstraintName(partition);

    const found = await this.prisma.$queryRaw<Array<{ validated: boolean | null }>>`
      SELECT (
        SELECT con.convalidated FROM pg_constraint con WHERE con.conrelid = c.oid AND con.conname = ${constraint}
      ) AS validated
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = ${partition} AND n.nspname = current_schema()
    `;
    if (found.length === 0) throw new Error(`Journal partition not found: ${partition}`);
    const validated = found[0]!.validated;
    if (validated === true) return;
    if (validated === null) {
      await this.prisma.$executeRawUnsafe(
        `ALTER TABLE "${partition}" ADD CONSTRAINT "${constraint}" CHECK (${boundsCheck(from, addMonths(from, 1))}) NOT VALID`,
      );
    }
    await this.prisma.$executeRawUnsafe(`ALTER TABLE "${partition}" VALIDATE CONSTRAINT "${constraint}"`);
  }

  /** Партиции таблицы журнала с верхней границей (`events-partitions.catalog.ts`). */
  private listPartitions(table: JournalTable): Promise<JournalPartition[]> {
    return listJournalPartitions(this.prisma, table);
  }
}

/**
 * Тело CHECK границ месяца — то же, что ограничение партиции: по нему `ATTACH`
 * доказывает, что строки в границах, не читая их (`occurred_at` и так NOT NULL).
 */
function boundsCheck(from: Date, to: Date): string {
  return `occurred_at >= '${from.toISOString()}' AND occurred_at < '${to.toISOString()}'`;
}
