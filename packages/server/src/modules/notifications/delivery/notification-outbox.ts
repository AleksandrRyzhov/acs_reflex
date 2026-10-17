import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  DELIVERY_CHANNELS,
  NOTIFICATION_MESSAGES,
  type DeliveryChannel,
  type DeliveryChannelState,
  type DeliveryErrorCode,
  type DeliveryOutcome,
  type DeliveryRecord,
  type DeliveryStats,
  type NotificationPriority,
} from '@reflex/shared';
import {
  DeliveryError,
  RECIPIENT_DIRECTORY,
  type ActiveRecipient,
  type NotificationTransport,
  type OutgoingNotification,
  type RecipientDirectory,
} from './delivery-types';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { OUTBOX_CLOCK, type OutboxClock } from './outbox-clock';
import {
  isPersistable,
  nullOutboxStore,
  OUTBOX_STORE,
  type OutboxPersistence,
  type StoredMessage,
} from './outbox-store';

export * from './delivery-types';

/** Ждущих сообщений у одного получателя, дальше старые `normal`/`bulk` выбрасываются. */
export const RECIPIENT_QUEUE_LIMIT = 200;
/** Ждущих всего, дальше новые `bulk` не принимаются. */
export const OUTBOX_TOTAL_LIMIT = 5000;
/** Записей в журнале отправки. */
export const DELIVERY_HISTORY_SIZE = 500;
/** Длина заголовка в журнале. */
export const DELIVERY_TITLE_LENGTH = 80;
/** Отсрочки повтора `temporary` (беда одного получателя): 2, 4, 8 … 30 мин, без предела срока. */
export const TEMPORARY_RETRY_FIRST_MS = 2_000;
export const TEMPORARY_RETRY_MAX_MS = 30 * 60_000;
/** Пауза всего канала после `channelUnavailable`: 1, 2, 4 … 30 мин с разбросом ±20 %. */
export const CHANNEL_PAUSE_FIRST_MS = 60_000;
export const CHANNEL_PAUSE_MAX_MS = 30 * 60_000;
export const CHANNEL_PAUSE_JITTER = 0.2;
/** «Отправить сейчас» (шаг 188): проверка связи канала — не чаще раза в 5 с. */
export const RETRY_NOW_MIN_INTERVAL_MS = 5_000;
/** Сколько на остановке досылаются тревоги. */
export const SHUTDOWN_GRACE_MS = 5_000;
/** Пауза перед новой попыткой прочитать сохранённое при запуске, когда БД не ответила. */
export const RESTORE_RETRY_MS = 10_000;

/** Сколько очередей (и пустых) держать, прежде чем убрать отжившие; пустая отжила через минуту. */
const IDLE_QUEUES_PRUNE_SIZE = 1000;
const IDLE_QUEUE_TTL_MS = 60_000;

const PRIORITY_RANK: Record<NotificationPriority, number> = { alarm: 0, normal: 1, bulk: 2 };

/** Кому было сообщение — для записи журнала: имя и канал. */
export type RecipientNote = Pick<ActiveRecipient, 'id' | 'name' | 'channel'>;

interface Entry {
  /** Id копии в БД; `null` — не сохраняется (`isPersistable` ложно). */
  readonly id: string | null;
  message: OutgoingNotification;
  /** Порядок постановки внутри приоритета. */
  seq: number;
  /** Раньше этого момента не отправлять (отсрочка `temporary`). */
  notBefore: number;
  /** Сколько раз уже был `temporary`. */
  failures: number;
  /** «Пропущено N сообщений»: N — у единственного такого сообщения получателя. */
  skipped?: number;
}

interface RecipientQueue {
  readonly key: string;
  readonly items: Entry[];
  /** Пауза получателя (`rateLimited`). */
  pausedUntil: number;
  /** Начало последней отправки — для темпа `spacingMs`. */
  lastSentAt: number;
  /** Канал получателя, когда он уже прочитан — для счётчика «в очереди» по каналам. */
  channel: DeliveryChannel | null;
  /** Последний прочитанный получатель — имя для записей журнала без чтения (перегрузка, остановка). */
  known: ActiveRecipient | null;
  /** Идёт ли цикл отправки этого получателя: в полёте — не больше одного сообщения. */
  draining: Promise<void> | null;
  /**
   * Прервать ожидание цикла: остановка не ждёт отсрочек очереди без тревог;
   * связь канала вернулась (`markChannelUp`) — отсрочки сброшены.
   */
  interrupt: AbortController | null;
}

interface ChannelState {
  inFlight: number;
  /**
   * Канал на паузе (шаги 186–187): `0` — на связи; иначе — момент следующей
   * проверки связи. Истёкшая пауза ещё не «на связи»: сообщения ждут проверки.
   */
  pausedUntil: number;
  /** Канальных ошибок и неудачных проверок подряд — длина следующей паузы; связь вернулась — 0. */
  failures: number;
  /** С какого момента канал на паузе; `null` — на связи. */
  since: number | null;
  /** Код последней канальной ошибки или неудачной проверки — как в журнале. */
  lastErrorCode: string | null;
  /** Идущая проверка связи: одна на канал, сколько бы получателей ни ждало. */
  probing: Promise<void> | null;
  /** Прервать ожидание проверки до `pausedUntil`: связь вернулась раньше (опрос бота). */
  probeWake: AbortController | null;
  /** Сколько раз связь возвращалась (`markChannelUp`): неудачная проверка не ставит паузу, если связь вернулась, пока она шла. */
  ups: number;
  /** Последнее «Отправить сейчас» с проверкой — не чаще `RETRY_NOW_MIN_INTERVAL_MS`. */
  lastRetryAt: number | null;
  readonly waiters: (() => void)[];
  sent: number;
  failed: number;
  dropped: number;
}

/** Кому отправлять; `drop` — выбросить с записью; `unavailable` — справочник не ответил (нет БД), подождать. */
type Resolution =
  | { recipient: ActiveRecipient }
  | { drop: DeliveryErrorCode; recipient: ActiveRecipient | null }
  | { unavailable: true };

/**
 * Одна очередь доставки в памяти для всех каналов (шаг 162; ADR-0032 п. 7,
 * ADR-0034 п. 3). Очередь — на получателя, внутри — по приоритету, затем по
 * порядку постановки; в полёте — не больше одного сообщения на получателя и
 * `maxInFlight` транспорта всего. Получатель читается в момент отправки.
 *
 * Неотправленное переживает перезапуск (шаг 185, ADR-0035, п. 1–4): каждое
 * сообщение получателю из таблицы отдаётся хранилищу `OUTBOX_STORE` (`track`),
 * итог — `settle`; хранилище пишет в БД только ждущее дольше 3 с. На остановке
 * до 5 с досылаются тревоги, остальное сохраняемое дописывается в БД; при
 * запуске сохранённое встаёт в очередь раньше нового, в прежнем порядке.
 * Теряются: ответы бота и письма с кодом (не сохраняются вовсе, на остановке —
 * `shutdown`), сообщения последних ~3 с перед внезапным отключением питания,
 * журнал отправки (кольцо в памяти). Тексты сообщений не логируются — в них ФИО.
 */
@Injectable()
export class NotificationOutbox implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NotificationOutbox.name);
  private readonly throttled: ThrottledLog;
  private readonly queues = new Map<string, RecipientQueue>();
  private readonly transports = new Map<DeliveryChannel, NotificationTransport>();
  private readonly channels = new Map<DeliveryChannel, ChannelState>();
  /** Новые записи — в конце; `history()` отдаёт новые сверху. */
  private readonly records: DeliveryRecord[] = [];
  private seq = 0;
  private waiting = 0;
  private stopping = false;
  /** Хранилище записало всё на остановке: новое не принимается. */
  private closed = false;
  private readonly abort = new AbortController();
  /** Вызываются в начале остановки, пока очередь ещё принимает: сводки почты отправляются сразу (шаг 170). */
  private readonly stopHooks: (() => void)[] = [];
  /** Сохраняемые в полёте: на остановке их копия тоже уходит в БД (отправка могла не завершиться). */
  private sendingSaved = 0;
  /** Запуск: идёт первое чтение сохранённого — циклы ждут его перед отправкой. */
  private loading: Promise<void> | null = null;
  private restored: Promise<void> | null = null;
  /** Случайное в [0, 1) — разброс паузы канала; тесты подставляют постоянное. */
  random: () => number = Math.random;

  constructor(
    @Inject(RECIPIENT_DIRECTORY) private readonly directory: RecipientDirectory,
    @Inject(OUTBOX_CLOCK) private readonly clock: OutboxClock,
    @Optional() @Inject(OUTBOX_STORE) private readonly store: OutboxPersistence = nullOutboxStore,
  ) {
    this.throttled = new ThrottledLog(this.logger, undefined, () => this.clock.now());
  }

  registerTransport(transport: NotificationTransport): void {
    this.transports.set(transport.channel, transport);
  }

  /**
   * Перед остановкой: `hook` ставит в очередь то, что ждало в памяти (сводки
   * почты). Чтобы такие сообщения не выбросились, их ставят с приоритетом
   * `alarm` — они досылаются те же 5 с, что и тревоги.
   */
  onStopping(hook: () => void): void {
    this.stopHooks.push(hook);
  }

  enqueue(message: OutgoingNotification): void {
    const id = isPersistable(message) ? Bun.randomUUIDv7() : null;
    // Остановка: несохраняемое теряется; сохраняемое уйдёт в БД с остальным, пока хранилище не закрыто.
    if (this.closed || (this.stopping && id === null)) {
      this.record(message, null, 'dropped', 'shutdown');
      return;
    }
    if (message.content.priority === 'bulk' && this.waiting >= OUTBOX_TOTAL_LIMIT) {
      this.record(message, null, 'dropped', 'overloaded');
      return;
    }
    const queue = this.queueFor(message);
    this.push(queue, { id, message, seq: ++this.seq, notBefore: 0, failures: 0 });
    // До переполнения: оно может сразу выбросить это же сообщение.
    if (id !== null) this.store.track(id, message);
    this.trimOverflow(queue);
    this.startDrain(queue);
  }

  /**
   * Запуск (транспорты уже зарегистрировались в `onModuleInit`): сохранённое
   * до перезапуска встаёт в очередь.
   */
  onApplicationBootstrap(): void {
    this.restored ??= this.restore();
  }

  /** Сохранённое прочитано и поставлено — для тестов. */
  whenRestored(): Promise<void> {
    return this.restored ?? Promise.resolve();
  }

  /**
   * Запись в журнал отправки о сообщении, которое не ставится в очередь
   * (шаг 164): «дубль» другого правила того же получателя, проход без итога
   * датчика; отчёт по расписанию отложен или не сформировался (шаг 166 —
   * `failed` с кодом ошибки отчёта). Счётчики канала не трогает — это не отказ доставки.
   */
  note(
    message: OutgoingNotification,
    recipient: RecipientNote,
    code: DeliveryErrorCode,
    outcome: 'dropped' | 'failed' = 'dropped',
  ): void {
    this.record(message, recipient, outcome, code, { count: false });
  }

  /** Журнал отправки: последние 500, новые сверху. */
  history(): readonly DeliveryRecord[] {
    return [...this.records].reverse();
  }

  stats(): DeliveryStats {
    const queued = new Map<DeliveryChannel, number>();
    for (const queue of this.queues.values()) {
      if (queue.channel) queued.set(queue.channel, (queued.get(queue.channel) ?? 0) + queue.items.length);
    }
    return {
      queued: this.waiting,
      channels: DELIVERY_CHANNELS.map((channel) => {
        const state = this.channels.get(channel);
        return {
          channel,
          sent: state?.sent ?? 0,
          failed: state?.failed ?? 0,
          dropped: state?.dropped ?? 0,
          queued: queued.get(channel) ?? 0,
        };
      }),
    };
  }

  /** Состояние каналов для экрана (шаг 188; ADR-0035, п. 8) — по `DELIVERY_CHANNELS`. */
  channelStates(): DeliveryChannelState[] {
    return DELIVERY_CHANNELS.map((channel) => this.channelState(channel));
  }

  /**
   * «Отправить сейчас» (шаг 188): проверка связи канала сразу, не дожидаясь
   * паузы; идущая проверка не повторяется — её итог и ждём. Удалась —
   * `markChannelUp` (и у канала на связи: сброшены адресные отсрочки, ждущее
   * уходит сразу); нет — пауза следующей длины. Чаще раза в 5 с на канал — без
   * проверки, текущее состояние. Выключенный канал не проверяется (`off`).
   */
  async retryNow(channel: DeliveryChannel): Promise<DeliveryChannelState> {
    const transport = this.transports.get(channel);
    if (!transport || !transport.isEnabled()) return this.channelState(channel);
    const state = this.channel(channel);
    const now = this.clock.now();
    if (state.lastRetryAt !== null && now - state.lastRetryAt < RETRY_NOW_MIN_INTERVAL_MS) {
      return this.channelState(channel);
    }
    state.lastRetryAt = now;
    if (state.pausedUntil > 0) {
      // Пауза кончается сейчас: ждущая её проверка просыпается и проверяет.
      state.pausedUntil = Math.min(state.pausedUntil, now);
      state.probeWake?.abort();
      await this.ensureProbe(channel, transport);
    } else {
      await (state.probing ?? this.track(state, this.check(channel, state, transport)));
    }
    return this.channelState(channel);
  }

  /** Канал на паузе (нет связи или она ещё не проверена) — опрос бота не зовёт `markChannelUp` на каждый ответ. */
  isPaused(channel: DeliveryChannel): boolean {
    return (this.channels.get(channel)?.pausedUntil ?? 0) > 0;
  }

  /**
   * Связь канала есть (шаг 187; ADR-0035, п. 7): удачная проверка, удачная
   * отправка или удачный `getUpdates` опроса бота. Пауза канала снята,
   * адресные отсрочки (`temporary`) сообщений канала сброшены — повтор сразу;
   * пауза получателя по `retry_after` (`queue.pausedUntil`) остаётся — её
   * требует Telegram. Ждущие циклы канала будятся и уходят в обычном темпе.
   */
  markChannelUp(channel: DeliveryChannel): void {
    const state = this.channel(channel);
    state.pausedUntil = 0;
    state.failures = 0;
    state.since = null;
    state.ups += 1;
    state.probeWake?.abort();
    for (const queue of this.queues.values()) {
      if (queue.channel !== channel) continue;
      for (const entry of queue.items) entry.notBefore = 0;
      queue.interrupt?.abort();
    }
  }

  /**
   * Остановка: несохраняемое (ответы бота, письма с кодом), кроме тревог,
   * выбрасывается; тревоги досылаются не дольше `SHUTDOWN_GRACE_MS`; всё
   * сохраняемое неотправленное дописывается в БД и уйдёт после запуска. В лог —
   * только числа.
   */
  async onModuleDestroy(): Promise<void> {
    if (this.stopping) return;
    for (const hook of this.stopHooks.splice(0)) {
      try {
        hook();
      } catch (error) {
        this.logger.error(`Notification stop hook failed: ${(error as Error)?.name ?? 'unknown'}`);
      }
    }
    this.stopping = true;
    let dropped = 0;
    for (const queue of this.queues.values()) {
      for (const entry of [...queue.items]) {
        if (entry.id !== null || entry.message.content.priority === 'alarm') continue;
        this.remove(queue, entry);
        this.record(entry.message, queue.known, 'dropped', 'shutdown');
        dropped += 1;
      }
      // Тревог нет — паузу не ждать: сохраняемое уйдёт после запуска.
      if (this.head(queue) === null) queue.interrupt?.abort();
    }
    // Ждущие слот канала проверят заново: без тревог их цикл закончится.
    for (const channel of this.channels.values()) for (const wake of channel.waiters.splice(0)) wake();
    const drains = [...this.queues.values()].flatMap((queue) => (queue.draining ? [queue.draining] : []));
    const graceOver = new AbortController();
    await Promise.race([
      Promise.all(drains).then(() => graceOver.abort()),
      this.clock.sleep(SHUTDOWN_GRACE_MS, graceOver.signal),
    ]);
    graceOver.abort();
    this.abort.abort();
    for (const channel of this.channels.values()) for (const wake of channel.waiters.splice(0)) wake();
    let saved = this.sendingSaved;
    let undelivered = 0;
    for (const queue of this.queues.values()) {
      for (const entry of queue.items) {
        if (entry.id !== null) saved += 1;
        else undelivered += 1;
      }
    }
    // Хранилище закрывается в начале `flushAll`: принятое позже уже не записалось бы.
    this.closed = true;
    await this.store.flushAll();
    if (saved > 0 || dropped > 0 || undelivered > 0) {
      this.logger.warn(
        `Notification outbox stopped: ${saved} saved for restart, ${dropped} dropped, ${undelivered} alarms undelivered`,
      );
    }
  }

  /**
   * Чтение сохранённого; БД не ответила — повтор через `RESTORE_RETRY_MS` до
   * остановки. Пока идёт первая попытка, циклы ждут её: сохранённое уйдёт раньше
   * пришедшего после запуска.
   */
  private async restore(): Promise<void> {
    let release!: () => void;
    this.loading = new Promise<void>((resolve) => (release = resolve));
    const loaded = (): void => {
      this.loading = null;
      release();
    };
    while (!this.stopping) {
      try {
        const stored = await this.store.loadPending();
        if (!this.stopping) this.put(stored);
        loaded();
        return;
      } catch (error) {
        this.throttled.warn('restore', `Notification outbox not restored: ${(error as Error)?.name ?? 'unknown'}`);
        // Новое не ждёт повтора: сохранённое встанет перед ним, когда прочитается.
        loaded();
      }
      await this.clock.sleep(RESTORE_RETRY_MS, this.abort.signal);
    }
    loaded();
  }

  /** Сохранённое — с отрицательными `seq` (`-N … -1`): раньше всего нового, в прежнем порядке. */
  private put(stored: readonly StoredMessage[]): void {
    const touched = new Set<RecipientQueue>();
    stored.forEach(({ id, message }, index) => {
      const queue = this.queueFor(message);
      this.push(queue, { id, message, seq: index - stored.length, notBefore: 0, failures: 0 });
      touched.add(queue);
    });
    for (const queue of touched) {
      this.trimOverflow(queue);
      this.startDrain(queue);
    }
    if (stored.length > 0) this.logger.log(`Notification outbox restored ${stored.length} unsent messages`);
  }

  private queueFor(message: OutgoingNotification): RecipientQueue {
    if (this.queues.size > IDLE_QUEUES_PRUNE_SIZE) this.pruneIdleQueues();
    const key = message.telegramChat
      ? `telegram:${message.telegramChat.chatId}`
      : message.directEmail
        ? `email:${message.directEmail.address.toLowerCase()}`
        : `recipient:${message.recipientId}`;
    let queue = this.queues.get(key);
    if (!queue) {
      queue = {
        key,
        items: [],
        pausedUntil: 0,
        lastSentAt: Number.NEGATIVE_INFINITY,
        channel: directChannel(message),
        known: null,
        draining: null,
        interrupt: null,
      };
      this.queues.set(key, queue);
    }
    return queue;
  }

  /**
   * Пустая очередь хранит темп и паузу получателя — поэтому не удаляется сразу
   * после отправки. Отжившие (темп и пауза в прошлом) убираются, когда их много.
   */
  private pruneIdleQueues(): void {
    const now = this.clock.now();
    for (const [key, queue] of this.queues) {
      if (
        queue.items.length === 0 &&
        !queue.draining &&
        queue.pausedUntil <= now &&
        queue.lastSentAt + IDLE_QUEUE_TTL_MS <= now
      ) {
        this.queues.delete(key);
      }
    }
  }

  private push(queue: RecipientQueue, entry: Entry): void {
    queue.items.push(entry);
    this.waiting += 1;
  }

  private remove(queue: RecipientQueue, entry: Entry): boolean {
    const index = queue.items.indexOf(entry);
    if (index < 0) return false;
    queue.items.splice(index, 1);
    this.waiting -= 1;
    return true;
  }

  /**
   * Больше `RECIPIENT_QUEUE_LIMIT` ждущих — выбрасываются самые старые
   * `normal`/`bulk`, в конец — одно «Пропущено N сообщений из-за перегрузки»
   * (у получателя оно одно: N растёт).
   */
  private trimOverflow(queue: RecipientQueue): void {
    if (queue.items.length <= RECIPIENT_QUEUE_LIMIT) return;
    let notice = queue.items.find((entry) => entry.skipped !== undefined);
    let dropped = 0;
    while (queue.items.length > RECIPIENT_QUEUE_LIMIT - (notice ? 0 : 1)) {
      const oldest = queue.items
        .filter((entry) => entry.skipped === undefined && entry.message.content.priority !== 'alarm')
        .reduce<Entry | null>((first, entry) => (first === null || entry.seq < first.seq ? entry : first), null);
      if (!oldest) break;
      this.remove(queue, oldest);
      this.finish(oldest);
      this.record(oldest.message, queue.known, 'dropped', 'overflow');
      dropped += 1;
    }
    if (dropped === 0) return;
    const count = (notice?.skipped ?? 0) + dropped;
    if (notice) {
      this.remove(queue, notice);
      this.finish(notice);
    }
    const message = skippedNotice(queue, count, this.clock.now());
    const id = isPersistable(message) ? Bun.randomUUIDv7() : null;
    notice = { id, message, seq: ++this.seq, notBefore: 0, failures: 0, skipped: count };
    this.push(queue, notice);
    if (id !== null) this.store.track(id, message);
  }

  /** Сообщение получило итог и ушло из очереди навсегда — копия в БД не нужна. */
  private finish(entry: Entry): void {
    if (entry.id !== null) this.store.settle(entry.id);
  }

  private startDrain(queue: RecipientQueue): void {
    if (queue.draining) return;
    queue.draining = this.drain(queue).finally(() => {
      queue.draining = null;
      // Пока цикл заканчивался, могло прийти новое сообщение (на остановке — только тревога).
      if (this.head(queue) !== null && !this.abort.signal.aborted) this.startDrain(queue);
    });
  }

  /** Пауза цикла; её прерывает остановка (`abort`) или `interrupt` (остановка без тревог, связь вернулась). */
  private pause(queue: RecipientQueue, ms: number): Promise<void> {
    return this.wait(queue, (signal) => this.clock.sleep(ms, signal));
  }

  /** Ожидание цикла, которое прерывают остановка и `queue.interrupt`. */
  private async wait(queue: RecipientQueue, until: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const interrupt = new AbortController();
    queue.interrupt = interrupt;
    try {
      await until(AbortSignal.any([this.abort.signal, interrupt.signal]));
    } finally {
      if (queue.interrupt === interrupt) queue.interrupt = null;
    }
  }

  /**
   * Следующее сообщение получателя: по приоритету, затем по порядку постановки.
   * На остановке — только тревоги: остальное сохранено до запуска.
   */
  private head(queue: RecipientQueue): Entry | null {
    let best: Entry | null = null;
    for (const entry of queue.items) {
      if (this.stopping && entry.message.content.priority !== 'alarm') continue;
      if (
        best === null ||
        PRIORITY_RANK[entry.message.content.priority] < PRIORITY_RANK[best.message.content.priority] ||
        (entry.message.content.priority === best.message.content.priority && entry.seq < best.seq)
      ) {
        best = entry;
      }
    }
    return best;
  }

  /**
   * Цикл отправки одного получателя. Каждый шаг заново выбирает голову очереди:
   * тревога, пришедшая во время паузы, уйдёт первой.
   */
  private async drain(queue: RecipientQueue): Promise<void> {
    while (!this.abort.signal.aborted) {
      const entry = this.head(queue);
      if (!entry) return;
      const readyAt = Math.max(entry.notBefore, queue.pausedUntil);
      if (readyAt > this.clock.now()) {
        await this.pause(queue, readyAt - this.clock.now());
        continue;
      }

      const resolution = await this.resolve(entry.message);
      // Запуск: сохранённое ещё читается — оно встанет раньше, голова выбирается заново.
      if (this.loading) {
        await this.loading;
        continue;
      }
      // Пока читался получатель, могла прийти тревога или сообщение — выброшено перегрузкой.
      if (this.head(queue) !== entry) continue;
      if ('unavailable' in resolution) {
        this.postpone(queue, entry, null, null);
        continue;
      }
      if (resolution.recipient) queue.known = resolution.recipient;
      if ('drop' in resolution) {
        this.remove(queue, entry);
        this.finish(entry);
        this.record(entry.message, resolution.recipient, 'dropped', resolution.drop);
        continue;
      }
      const recipient = resolution.recipient;
      queue.channel = recipient.channel;
      const transport = this.transports.get(recipient.channel);
      if (!transport) {
        this.remove(queue, entry);
        this.finish(entry);
        this.record(entry.message, recipient, 'dropped', 'channelNotConfigured');
        continue;
      }

      const channel = this.channel(recipient.channel);
      // Канал на паузе — не сообщение, а проверка связи, одна на канал (шаг 187).
      if (channel.pausedUntil > 0) {
        const probe = this.ensureProbe(recipient.channel, transport);
        await this.wait(queue, (signal) => untilAborted(probe, signal));
        continue;
      }
      const waitUntil = queue.lastSentAt + transport.pacing(recipient).spacingMs;
      if (waitUntil > this.clock.now()) {
        await this.pause(queue, waitUntil - this.clock.now());
        continue;
      }
      if (channel.inFlight >= transport.maxInFlight) {
        await new Promise<void>((resolve) => channel.waiters.push(resolve));
        continue;
      }

      this.remove(queue, entry);
      channel.inFlight += 1;
      if (entry.id !== null) this.sendingSaved += 1;
      queue.lastSentAt = this.clock.now();
      try {
        await transport.send(recipient, entry.message);
        // Ушло, пока канал на паузе (было в полёте), — связь есть.
        if (channel.pausedUntil > 0) this.markChannelUp(recipient.channel);
        else channel.failures = 0;
        this.finish(entry);
        this.record(entry.message, recipient, 'sent', null);
      } catch (error) {
        await this.failed(queue, entry, recipient, channel, error);
      } finally {
        channel.inFlight -= 1;
        if (entry.id !== null) this.sendingSaved -= 1;
        channel.waiters.shift()?.();
      }
    }
  }

  private async resolve(message: OutgoingNotification): Promise<Resolution> {
    if (message.telegramChat) {
      const chat = message.telegramChat;
      return {
        recipient: {
          id: null,
          name: chat.name,
          channel: 'telegram',
          telegramChatId: chat.chatId,
          // Id групп в Telegram отрицательные, личных чатов — положительные.
          telegramKind: chat.chatId < 0n ? 'group' : 'private',
          email: null,
        },
      };
    }
    if (message.directEmail) {
      const target = message.directEmail;
      return {
        recipient: {
          id: target.recipientId,
          name: target.name,
          channel: 'email',
          telegramChatId: null,
          telegramKind: null,
          email: target.address,
        },
      };
    }
    let snapshot;
    try {
      snapshot = await this.directory.find(message.recipientId!);
    } catch (error) {
      // БД недоступна — как временная ошибка канала: сообщение подождёт.
      this.logger.warn(`Notification recipient lookup failed: ${(error as Error).name}`);
      return { unavailable: true };
    }
    if (!snapshot || snapshot.status !== 'active') return { drop: 'recipientInactive', recipient: snapshot };
    return { recipient: snapshot };
  }

  private async failed(
    queue: RecipientQueue,
    entry: Entry,
    recipient: ActiveRecipient,
    channel: ChannelState,
    error: unknown,
  ): Promise<void> {
    const failure =
      error instanceof DeliveryError ? error : DeliveryError.temporary((error as Error)?.name ?? 'unknown');
    if (!(error instanceof DeliveryError)) this.logger.warn(`Notification transport failed: ${failure.code}`);
    const now = this.clock.now();

    switch (failure.kind) {
      case 'rateLimited':
        queue.pausedUntil = now + (failure.retryAfterMs ?? TEMPORARY_RETRY_FIRST_MS);
        this.retry(queue, entry, recipient, failure.code);
        return;
      case 'temporary':
        this.postpone(queue, entry, recipient, failure.code);
        return;
      case 'recipientGone':
        this.finish(entry);
        this.record(entry.message, recipient, 'failed', failure.code);
        for (const rest of queue.items.splice(0)) {
          this.waiting -= 1;
          this.finish(rest);
          this.record(rest.message, recipient, 'dropped', 'recipientGone');
        }
        if (recipient.id !== null) await this.markGone({ ...recipient, id: recipient.id }, failure.goneStatus ?? 'blocked');
        return;
      case 'recipientMoved':
        if (entry.message.telegramChat && failure.movedToChatId !== undefined) {
          entry.message = {
            ...entry.message,
            telegramChat: { ...entry.message.telegramChat, chatId: failure.movedToChatId },
          };
        } else if (recipient.id !== null) {
          this.directory.forget(recipient.id);
        }
        // Темп — к новому чату: прежний id больше не существует.
        queue.lastSentAt = Number.NEGATIVE_INFINITY;
        this.retry(queue, entry, recipient, failure.code);
        return;
      case 'channelUnavailable':
        // Канал уже на паузе (отказали несколько сообщений в полёте) — без новой записи и без роста паузы.
        if (channel.pausedUntil > 0) {
          this.push(queue, entry);
          return;
        }
        this.pauseChannel(channel, failure.code, now);
        this.retry(queue, entry, recipient, failure.code);
        return;
      case 'rejected':
        this.finish(entry);
        this.record(entry.message, recipient, 'failed', failure.code);
        return;
    }
  }

  /**
   * Повтор с отсрочкой 2, 4, 8 … 30 мин без предела срока (шаг 186, ADR-0035,
   * п. 5): сообщение ждёт, пока не уйдёт. Сообщение уже вынуто из очереди
   * (`temporary`) или ещё в ней (справочник не ответил).
   */
  private postpone(queue: RecipientQueue, entry: Entry, recipient: ActiveRecipient | null, code: string | null): void {
    const inQueue = queue.items.includes(entry);
    const delay = Math.min(TEMPORARY_RETRY_MAX_MS, TEMPORARY_RETRY_FIRST_MS * 2 ** entry.failures);
    entry.failures += 1;
    entry.notBefore = this.clock.now() + delay;
    if (inQueue) return;
    if (recipient && code) this.retry(queue, entry, recipient, code);
    else this.push(queue, entry);
  }

  /** Канал — на паузу следующей длины: 1, 2, 4 … 30 мин (шаг 186). */
  private pauseChannel(channel: ChannelState, code: string, now: number): void {
    channel.pausedUntil = now + channelPauseMs(channel.failures, this.random);
    channel.failures += 1;
    channel.since ??= now;
    channel.lastErrorCode = code;
  }

  /** Проверка связи канала: идущая или новая — одна на канал одновременно. */
  private ensureProbe(name: DeliveryChannel, transport: NotificationTransport): Promise<void> {
    const state = this.channel(name);
    return state.probing ?? this.track(state, this.probe(name, state, transport));
  }

  /** Идущая проверка канала — `probing`, пока не закончится. */
  private track(state: ChannelState, check: Promise<void>): Promise<void> {
    const probing = check.finally(() => {
      if (state.probing === probing) state.probing = null;
    });
    state.probing = probing;
    return probing;
  }

  /**
   * Дождаться конца паузы и проверить связь (`transport.probe`) — не сообщением.
   * Удалась — `markChannelUp`; нет — пауза следующей длины, сообщения не
   * пробуются. Связь могла вернуться другим путём (опрос бота) — тогда
   * проверка не нужна.
   */
  private async probe(name: DeliveryChannel, state: ChannelState, transport: NotificationTransport): Promise<void> {
    while (state.pausedUntil > this.clock.now() && !this.abort.signal.aborted) {
      const wake = new AbortController();
      state.probeWake = wake;
      try {
        await this.clock.sleep(state.pausedUntil - this.clock.now(), AbortSignal.any([this.abort.signal, wake.signal]));
      } finally {
        if (state.probeWake === wake) state.probeWake = null;
      }
    }
    if (state.pausedUntil === 0 || this.abort.signal.aborted) return;
    await this.check(name, state, transport);
  }

  /**
   * Сама проверка связи: удалась — `markChannelUp`; нет — пауза следующей
   * длины, если связь не вернулась другим путём, пока проверка шла.
   */
  private async check(name: DeliveryChannel, state: ChannelState, transport: NotificationTransport): Promise<void> {
    const ups = state.ups;
    try {
      await transport.probe();
    } catch (error) {
      const failure =
        error instanceof DeliveryError ? error : DeliveryError.channelUnavailable((error as Error)?.name ?? 'unknown');
      if (!(error instanceof DeliveryError)) this.logger.warn(`Notification channel probe failed: ${failure.code}`);
      if (state.ups === ups) this.pauseChannel(state, failure.code, this.clock.now());
      return;
    }
    this.markChannelUp(name);
  }

  private retry(queue: RecipientQueue, entry: Entry, recipient: ActiveRecipient, code: string): void {
    this.push(queue, entry);
    this.record(entry.message, recipient, 'retrying', code);
  }

  private async markGone(recipient: ActiveRecipient & { id: string }, status: 'blocked' | 'left'): Promise<void> {
    try {
      await this.directory.markGone(recipient, status);
    } catch (error) {
      this.logger.error(`Notification recipient status not saved: ${(error as Error).name}`);
    }
  }

  /** Состояние канала: `off` — нет транспорта или он выключен; время — ISO. */
  private channelState(channel: DeliveryChannel): DeliveryChannelState {
    let queued = 0;
    let oldest: number | null = null;
    for (const queue of this.queues.values()) {
      if (queue.channel !== channel) continue;
      queued += queue.items.length;
      for (const entry of queue.items) {
        const at = entry.message.createdAt.getTime();
        if (oldest === null || at < oldest) oldest = at;
      }
    }
    const transport = this.transports.get(channel);
    const state = this.channels.get(channel);
    const off = !transport || !transport.isEnabled();
    const paused = !off && state !== undefined && state.pausedUntil > 0;
    return {
      channel,
      state: off ? 'off' : paused ? 'paused' : 'ok',
      since: paused && state.since !== null ? new Date(state.since).toISOString() : null,
      nextAttemptAt: paused ? new Date(state.pausedUntil).toISOString() : null,
      lastErrorCode: paused ? state.lastErrorCode : null,
      queued,
      oldestQueuedAt: oldest === null ? null : new Date(oldest).toISOString(),
    };
  }

  private channel(channel: DeliveryChannel): ChannelState {
    let state = this.channels.get(channel);
    if (!state) {
      state = {
        inFlight: 0,
        pausedUntil: 0,
        failures: 0,
        since: null,
        lastErrorCode: null,
        probing: null,
        probeWake: null,
        ups: 0,
        lastRetryAt: null,
        waiters: [],
        sent: 0,
        failed: 0,
        dropped: 0,
      };
      this.channels.set(channel, state);
    }
    return state;
  }

  private record(
    message: OutgoingNotification,
    recipient: RecipientNote | null,
    outcome: DeliveryOutcome,
    errorCode: DeliveryErrorCode | null,
    options: { count: boolean } = { count: true },
  ): void {
    const channel = recipient?.channel ?? directChannel(message);
    if (channel && outcome !== 'retrying' && options.count) {
      const state = this.channel(channel);
      if (outcome === 'sent') state.sent += 1;
      else if (outcome === 'failed') state.failed += 1;
      else state.dropped += 1;
    }
    this.records.push({
      at: new Date(this.clock.now()).toISOString(),
      recipientId:
        recipient?.id ?? message.recipientId ?? message.telegramChat?.recipientId ?? message.directEmail?.recipientId ?? null,
      recipientName: recipient?.name ?? message.telegramChat?.name ?? message.directEmail?.name ?? '',
      channel,
      source: { kind: message.source.kind, id: message.source.id ?? null, label: message.source.label },
      outcome,
      errorCode,
      title: message.content.title.slice(0, DELIVERY_TITLE_LENGTH),
    });
    if (this.records.length > DELIVERY_HISTORY_SIZE) this.records.splice(0, this.records.length - DELIVERY_HISTORY_SIZE);
  }
}

/**
 * Пауза канала после `failures` канальных ошибок подряд: 1, 2, 4 … 30 мин,
 * умноженная на `1 ± CHANNEL_PAUSE_JITTER` — после обрыва каналы и серверы не
 * стучатся разом. `random` — в [0, 1): 0,5 — ровно без разброса.
 */
export function channelPauseMs(failures: number, random: () => number): number {
  const base = Math.min(CHANNEL_PAUSE_MAX_MS, CHANNEL_PAUSE_FIRST_MS * 2 ** failures);
  return Math.round(base * (1 + CHANNEL_PAUSE_JITTER * (2 * random() - 1)));
}

/** Ждёт `promise`, но не дольше отмены `signal` (без ошибки). */
function untilAborted(promise: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      signal.removeEventListener('abort', done);
      resolve();
    };
    signal.addEventListener('abort', done);
    promise.then(done, done);
  });
}

/** «Пропущено N сообщений из-за перегрузки» — адресовано тому же получателю, что и очередь. */
function skippedNotice(queue: RecipientQueue, count: number, now: number): OutgoingNotification {
  const text = NOTIFICATION_MESSAGES.skipped(count);
  const content = {
    icon: '⚠️',
    title: text.title,
    lines: text.lines ?? [],
    at: new Date(now).toISOString(),
    late: false,
    priority: 'normal' as const,
    trigger: null,
  };
  const source = { kind: 'system' as const, label: NOTIFICATION_MESSAGES.sources.system };
  const head = queue.items[0]!.message;
  if (head.telegramChat) return { telegramChat: head.telegramChat, content, source, createdAt: new Date(now) };
  if (head.directEmail) return { directEmail: head.directEmail, content, source, createdAt: new Date(now) };
  return { recipientId: head.recipientId!, content, source, createdAt: new Date(now) };
}

/** Канал сообщения, адресованного напрямую (ответ бота, письмо с кодом); получателю из таблицы — `null` до чтения. */
function directChannel(message: OutgoingNotification): DeliveryChannel | null {
  if (message.telegramChat) return 'telegram';
  if (message.directEmail) return 'email';
  return null;
}
