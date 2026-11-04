import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  isEventType,
  SSE_JOURNAL_ID_FIELDS,
  truncateSummary,
  visibleEventTypes,
  type EventType,
  type Permission,
  type SseFrameData,
  type SseFrameIdField,
} from '@reflex/shared';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { PrismaService } from '../../database/prisma.service';
import {
  SSE_OUTBOX_BATCH_SIZE,
  SSE_OUTBOX_CLEANUP_INTERVAL_MS,
  SSE_OUTBOX_HOLE_WAIT_MS,
  SSE_OUTBOX_MAX_HOLES,
  SSE_OUTBOX_POLL_INTERVAL_MS,
  SSE_OUTBOX_RETENTION_MS,
  SSE_REPLAY_LIMIT,
} from './sse.constants';
import { SseHub, type OutboxMessage } from './sse.hub';

/**
 * Результат догона по Last-Event-ID (шаг 40).
 *
 * `resyncRequired`, а не пустой список с флагом: явное разделение читается
 * на месте вызова (SseController) — либо шлём догон, либо один служебный
 * кадр, третьего не дано.
 */
export type ReplayResult =
  | { readonly kind: 'ok'; readonly messages: readonly OutboxMessage[] }
  | { readonly kind: 'resyncRequired' };

/**
 * Колонки строки журнала, нужные кадру (шаги 193–194): ключ для сопоставления,
 * идентификаторы сущностей (`SSE_JOURNAL_ID_FIELDS`), оператор и строка журнала.
 * `callId` в журнале нет — его несёт только адресный кадр.
 * Остальные три десятка колонок (адрес, user-agent, снимки имён) на каждую
 * рассылку не читаются, и в кадр не попадает ничего сверх этого списка.
 */
const EVENT_FRAME_SELECT = {
  id: true,
  userId: true,
  personaId: true,
  deviceId: true,
  departmentId: true,
  accessGroupId: true,
  scheduleId: true,
  entityId: true,
  actorUserId: true,
  actorNameSnapshot: true,
  actorLoginSnapshot: true,
  summary: true,
} as const satisfies Record<'id' | (typeof SSE_JOURNAL_ID_FIELDS)[number] | 'actorUserId' | 'actorNameSnapshot' | 'actorLoginSnapshot' | 'summary', true>;

type FrameRow = { readonly [K in keyof typeof EVENT_FRAME_SELECT]: K extends 'id' ? bigint : string | null };

/**
 * Довозит записи из `event_outbox` до подключённых SSE-клиентов,
 * показывая каждому только то, что ему разрешено видеть (шаг 39).
 *
 * Polling 500 мс + poke() — см. docs/plan/steps/039-outbox-dispatcher.md:
 * один polling даёт задержку до полусекунды на каждое действие, один poke()
 * не гарантирует доставку (событие другого процесса или пропущенное из-за
 * гонки зависнет навсегда). Вместе — мгновенная реакция в обычном случае
 * и гарантия в исключительном.
 */
@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private cleanupTimer: ReturnType<typeof setInterval> | undefined;
  /** Batches and cleanups in flight — onModuleDestroy waits for them (see BackgroundWork). */
  private readonly work = new BackgroundWork();

  /** Идёт обработка пачки прямо сейчас. */
  private processing = false;
  /** poke()/тик таймера пришли, пока предыдущая пачка ещё обрабатывалась — пройти ещё раз без пропуска. */
  private pending = false;
  /**
   * Курсор прогресса рассылки — последний уже разосланный id. Только
   * в памяти процесса, не в БД: записи outbox больше не удаляются сразу
   * после рассылки (шаг 40, они нужны для догона), поэтому без курсора
   * run() рассылал бы одни и те же записи на каждом тике/poke() заново.
   *
   * Сброс на перезапуске (0n) безопасен и не противоречит запрету хранить
   * в памяти историю для клиентов: заново разосланное — не дыра и не
   * потеря для клиентов (broadcast() у каждого свой minBroadcastId), а
   * не более чем лишний, идемпотентный invalidateQueries на уже открытых
   * соединениях, переживших рестарт как раз мимо этого запрета.
   */
  private lastDispatchedId = 0n;
  /**
   * Пропуски номеров за курсором (аудит 2026-10): id из последовательности
   * выдаётся при вставке, а запись видна после коммита. Транзакция, начатая
   * раньше соседней, но закоммиченная позже, приходит с id меньше курсора —
   * раньше такая запись не рассылалась никогда, и открытые экраны не узнавали
   * об изменении. Номер → когда пропуск замечен; ждём SSE_OUTBOX_HOLE_WAIT_MS,
   * дольше живёт только номер откаченной транзакции.
   */
  private readonly holes = new Map<bigint, number>();
  /**
   * Разосланные с опозданием (заполненные пропуски) → когда. Догон по
   * Last-Event-ID включает их и при id меньше присланного: клиент, который
   * отключился до их коммита, иначе не получил бы их никогда.
   */
  private readonly lateDispatched = new Map<bigint, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: SseHub,
    @Inject(SSE_OUTBOX_POLL_INTERVAL_MS) private readonly pollIntervalMs: number,
    @Inject(SSE_OUTBOX_CLEANUP_INTERVAL_MS) private readonly cleanupIntervalMs: number,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => this.poke(), this.pollIntervalMs);
    this.cleanupTimer = setInterval(() => void this.cleanup(), this.cleanupIntervalMs);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    // Дождаться начатой пачки и очистки: иначе их следующий запрос уйдёт уже
    // после закрытия приложения. Повторный проход по pending после остановки
    // не начнётся — poke() его отклонит.
    await this.work.stop();
  }

  /** Вызывается после коммита транзакции, записавшей событие (см. withDomainEvents/AuditWriter). */
  poke(): void {
    if (this.processing) {
      this.pending = true;
      return;
    }

    const batch = this.work.run(() =>
      this.run().catch((error: unknown) => {
        this.logger.error(
          'Рассылка event_outbox упала',
          error instanceof Error ? error.stack : String(error),
        );
      }),
    );
    // Остановка началась: новых пачек нет. Неразосланное догонит по
    // Last-Event-ID клиент, переподключившийся к следующему процессу.
    if (!batch) return;

    this.processing = true;
    void batch.finally(() => {
      this.processing = false;
      if (this.pending) {
        this.pending = false;
        this.poke();
      }
    });
  }

  private async run(): Promise<void> {
    const now = Date.now();
    this.forgetExpired(now);

    const after = { id: { gt: this.lastDispatchedId } };
    const awaited = [...this.holes.keys()];
    const entries = await this.prisma.eventOutbox.findMany({
      where: awaited.length > 0 ? { OR: [after, { id: { in: awaited } }] } : after,
      take: SSE_OUTBOX_BATCH_SIZE,
      orderBy: { id: 'asc' },
    });

    if (entries.length === 0) return;

    const events = await this.loadEvents(entries);
    const cursor = this.lastDispatchedId;

    // Рассылаем, даже если подключений сейчас нет: broadcast() на пустом
    // реестре — no-op (см. SseHub). Запись не удаляется сразу — она нужна
    // ещё некоторое время как источник догона по Last-Event-ID (шаг 40);
    // её убирает cleanup() по возрасту, не эта функция.
    for (const entry of entries) {
      const late = entry.id <= cursor;
      if (late) {
        this.holes.delete(entry.id);
        this.lateDispatched.set(entry.id, now);
      } else {
        this.noteHoles(entry.id, now);
        this.lastDispatchedId = entry.id;
      }
      if (!isEventType(entry.type)) continue;

      this.hub.broadcast(
        {
          id: entry.id.toString(),
          type: entry.type as EventType,
          data: this.toFrameData(events.get(entry.eventId.toString())),
        },
        { late },
      );
    }
  }

  /**
   * Номера между курсором и `id` — пропуски: их транзакции ещё не
   * закоммичены (или откатились). Первый проход процесса пропусков не
   * отмечает: что меньше первой увиденной записи, разослано прошлым
   * процессом или вычищено.
   */
  private noteHoles(id: bigint, now: number): void {
    if (this.lastDispatchedId === 0n) return;
    for (let missing = this.lastDispatchedId + 1n; missing < id; missing += 1n) {
      if (this.holes.size >= SSE_OUTBOX_MAX_HOLES) return;
      this.holes.set(missing, now);
    }
  }

  private forgetExpired(now: number): void {
    for (const [id, seenAt] of this.holes) {
      if (now - seenAt > SSE_OUTBOX_HOLE_WAIT_MS) this.holes.delete(id);
    }
    // Догону поздние нужны, пока запись жива: позже её вычистит cleanup().
    for (const [id, sentAt] of this.lateDispatched) {
      if (now - sentAt > SSE_OUTBOX_RETENTION_MS) this.lateDispatched.delete(id);
    }
  }

  /**
   * event_outbox ссылается на events без физического FK (шаг 42,
   * см. комментарий у модели EventOutbox в schema.prisma) — партия
   * подгружается отдельным запросом вместо Prisma `include`.
   *
   * По паре (время, id), а не по одному id: PK журнала — (occurred_at, id)
   * (ADR-0023, п. 4), и только с временем запрос идёт по индексу своей
   * партиции, а не перебирает весь бессрочный журнал.
   */
  private async loadEvents(
    entries: ReadonlyArray<{ eventId: bigint; occurredAt: Date }>,
  ): Promise<Map<string, FrameRow>> {
    if (entries.length === 0) return new Map();
    const rows = await this.prisma.event.findMany({
      where: { OR: entries.map((entry) => ({ occurredAt: entry.occurredAt, id: entry.eventId })) },
      // Только то, что уходит в кадр (шаг 193): строка журнала — ещё три
      // десятка колонок (адрес, user-agent, снимки имён), читать их на каждую
      // рассылку незачем.
      select: EVENT_FRAME_SELECT,
    });
    return new Map(rows.map((row) => [row.id.toString(), row]));
  }

  /**
   * Удаляет записи outbox старше SSE_OUTBOX_RETENTION_MS.
   *
   * Отдельный таймер, не часть run(): запись должна пережить рассылку —
   * она ещё нужна как источник догона по Last-Event-ID (шаг 40) — и
   * удаляться по возрасту независимо от того, идёт ли сейчас рассылка
   * или подключён ли вообще кто-то.
   *
   * Публичный: интеграционные тесты вызывают его напрямую, не дожидаясь
   * реального интервала таймера — тот же приём, что и у poke().
   */
  async cleanup(): Promise<void> {
    await this.work.run(() => this.purgeStale());
  }

  private async purgeStale(): Promise<void> {
    try {
      const threshold = new Date(Date.now() - SSE_OUTBOX_RETENTION_MS);
      const stale = await this.prisma.eventOutbox.findMany({
        where: { createdAt: { lt: threshold } },
        orderBy: { id: 'desc' },
        take: 1,
        select: { id: true },
      });
      if (stale.length === 0) return;

      // lastPurgedId двигается только вперёд: под одновременный вызов
      // (таймер и ручной вызов из теста) GREATEST не даст записанной
      // границе откатиться назад более свежим, но по случайности меньшим
      // значением из параллельного прохода. upsert, а не update: строка
      // курсора создаётся здесь же при первом вызове, а не INSERT'ом
      // в миграции — тестовые изолированные схемы (testing/e2e-database.ts)
      // снимают только DDL, данные миграций в них не попадают.
      await this.prisma.$executeRaw`
        INSERT INTO "event_outbox_cursor" (id, last_purged_id) VALUES (1, ${stale[0]!.id})
        ON CONFLICT (id) DO UPDATE
          SET last_purged_id = GREATEST("event_outbox_cursor".last_purged_id, EXCLUDED.last_purged_id)
      `;
      await this.prisma.eventOutbox.deleteMany({ where: { createdAt: { lt: threshold } } });
    } catch (error) {
      this.logger.error(
        'Очистка event_outbox упала',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Догон пропущенного по Last-Event-ID (шаг 40).
   *
   * `lastEventId` — идентификатор последней записи outbox, полученной
   * клиентом до разрыва. Порядок проверок важен:
   *
   * 1. Если история до этого id уже вычищена (lastPurgedId её перегнал) —
   *    resyncRequired: докатывать нечего, часть событий безвозвратно ушла.
   * 2. Если пропущенных больше SSE_REPLAY_LIMIT — тоже resyncRequired,
   *    даже если формально можно было бы всё найти: смысл лимита —
   *    не устраивать клиенту сотни последовательных invalidateQueries.
   *
   * Лимит и проверка "устарел ли id" считаются по ПОЛНОМУ набору
   * пропущенного, до фильтрации по правам: право видеть меньше типов
   * событий не должно занижать оценку того, сколько на самом деле
   * пропущено — иначе узкие права давали бы догон там, где для admin'а
   * тот же самый разрыв потребовал бы resync.
   */
  async replay(lastEventId: bigint, permissions: ReadonlySet<Permission>): Promise<ReplayResult> {
    // Строку курсора создаёт cleanup() при первой же очистке (см. её
    // комментарий) — до этого момента ничего ещё не вычищалось, поэтому
    // отсутствие строки означает lastPurgedId = 0, не отдельную ошибку.
    const cursor = await this.prisma.eventOutboxCursor.findUnique({ where: { id: 1 } });
    const lastPurgedId = cursor?.lastPurgedId ?? 0n;
    if (lastEventId < lastPurgedId) {
      return { kind: 'resyncRequired' };
    }

    const newest = await this.prisma.eventOutbox.findFirst({
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    // lastEventId больше любого когда-либо выданного id — значение из
    // другого процесса/будущей жизни сервера или подделанное клиентом.
    // Сравниваем с lastPurgedId тоже: пустой outbox (всё разослано
    // и вычищено) не должен читаться как "id из будущего".
    const highestKnownId = newest ? newest.id : lastPurgedId;
    if (lastEventId > highestKnownId) {
      return { kind: 'resyncRequired' };
    }

    // Плюс разосланные с опозданием (заполненные пропуски) с id не больше
    // присланного: клиент мог отключиться раньше, чем их закоммитили.
    const late = [...this.lateDispatched.keys()].filter((id) => id <= lastEventId);
    const missed = { id: { gt: lastEventId } };
    const entries = await this.prisma.eventOutbox.findMany({
      where: late.length > 0 ? { OR: [missed, { id: { in: late } }] } : missed,
      orderBy: { id: 'asc' },
      take: SSE_REPLAY_LIMIT + 1,
    });

    if (entries.length > SSE_REPLAY_LIMIT) {
      return { kind: 'resyncRequired' };
    }

    const events = await this.loadEvents(entries);
    const visible = new Set(visibleEventTypes(permissions));
    const messages = entries
      .filter((entry) => isEventType(entry.type) && visible.has(entry.type))
      .map((entry) => ({
        id: entry.id.toString(),
        type: entry.type as EventType,
        data: this.toFrameData(events.get(entry.eventId.toString()), { replayed: true }),
      }));

    return { kind: 'ok', messages };
  }

  /**
   * Данные кадра из строки журнала (шаг 194). Нет строки (вычищена, гонка) —
   * кадр без id: клиент перечитает по общему ключу типа.
   */
  private toFrameData(row: FrameRow | undefined, options: { readonly replayed?: boolean } = {}): SseFrameData {
    const ids: Partial<Record<SseFrameIdField, string>> = {};
    if (row) {
      for (const field of SSE_JOURNAL_ID_FIELDS) {
        const value = row[field];
        if (value !== null) ids[field] = value;
      }
    }
    return {
      ids,
      ...(row?.actorUserId
        ? { actor: { id: row.actorUserId, name: row.actorNameSnapshot ?? row.actorLoginSnapshot ?? '' } }
        : {}),
      ...(row?.summary ? { summary: truncateSummary(row.summary) } : {}),
      ...(options.replayed ? { replayed: true as const } : {}),
    };
  }
}
