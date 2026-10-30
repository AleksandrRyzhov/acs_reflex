import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  isInsideSchedule,
  NOTIFICATION_MESSAGES,
  NOTIFICATION_TRIGGERS,
  zonedDateString,
  type DeliveryErrorCode,
  type NotificationContent,
} from '@reflex/shared';
import type { CommittedTerminalRow, DecidedPassage } from '../../../common/events/domain-events.map';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { PrismaService } from '../../../database/prisma.service';
import { PassagePhotoStorage, type PassagePhotoKey } from '../../devices/events/passage-photo-storage';
import { PersonasRepository } from '../../personas/personas.repository';
import { TerritoriesRepository } from '../../territories/territories.repository';
import { FoldStore } from '../delivery/fold-store';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { MailDigest } from '../mail/mail-digest';
import { MissedEventsService } from '../missed/missed-events.service';
import { BurstFolder, summarizeBurst, type BurstItem } from './burst-folder';
import { classifyTerminalEvent, isPassageCode } from './classify-terminal-event';
import {
  formatBurstLine,
  formatRangeTime,
  formatNotification,
  hhmm,
  type NotificationEvent,
  type NotificationPersona,
  type TerminalTrigger,
} from './format-notification';
import { RuleIndex, type IndexedRecipient, type IndexedRule, type RuleSnapshot } from './rule-index';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from './router-settings';

/** Доменное событие, принятое в пакет, — в порядке прихода: итог датчика идёт после своей строки. */
type Incoming =
  | { readonly kind: 'rows'; readonly deviceId: string; readonly rows: readonly CommittedTerminalRow[] }
  | { readonly kind: 'decided'; readonly outcomes: readonly DecidedPassage[] };

/** Строка терминала с триггерами-кандидатами. */
interface Candidate {
  readonly deviceId: string;
  readonly row: CommittedTerminalRow;
  readonly triggers: readonly TerminalTrigger[];
}

/** Доступ на двери «по датчику», ждущий итога. */
interface Waiting extends Candidate {
  readonly expiresAt: number;
}

/** Кому уходит сводка: после перезапуска правила может не быть в индексе (выключено). */
interface FoldTarget {
  readonly source: OutgoingNotification['source'];
  readonly recipientId: string;
}

/** Ключ события в сводке «за время без связи» — для кнопки «Показать пропущенные» (шаг 218). */
interface StaleEvent {
  readonly occurredAt: Date;
  readonly serialNo: bigint;
  readonly trigger: string;
}

/** Старые события одного правила с одного терминала одному получателю — одна сводка. */
interface StaleBucket extends FoldTarget {
  readonly deviceId: string;
  readonly deviceName: string;
  /** Получатель — чат Telegram: под сводкой кнопка (шаг 218). */
  readonly telegram: boolean;
  /** Строки `notification_fold_items` (шаг 190). */
  readonly ids: string[];
  /** Ключи событий; их меньше `count` — часть строк записана до шага 218, кнопки нет. */
  readonly events: StaleEvent[];
  count: number;
  from: Date;
  to: Date;
  flushAt: number;
}

/**
 * Маршрутизатор событий (шаг 164; ADR-0032, п. 6–7): записанная строка
 * терминала → сообщения тем получателям, чьи правила она задевает.
 *
 * - Источник — доменные события после коммита: `journal.committed` (приём) и
 *   `passage.decided` (датчик двери), а не опрос журнала. Пакет — раз в
 *   `batchMs`, обработка пакетов и таймера — по одной, по порядку.
 * - Доступ на двери «по датчику» ждёт итога в памяти: `confirmed` —
 *   сообщение, `abandoned` — тишина, без итога за 10 минут — запись в журнале
 *   отправки «проход без итога датчика». Отказы и тревоги не ждут.
 * - Повтор строки (выборка прочитала страницу дважды) отсекается кэшем ключей.
 * - Событие, совпавшее с несколькими правилами одного получателя, — одно
 *   сообщение (первое правило по имени), остальные — «дубль» в журнале.
 * - Старше 6 ч — сводкой «за время без связи»; старше 2 мин — «с опозданием».
 * - Всплеск в чат Telegram — сводкой (BurstFolder); тревоги — всегда по одной.
 * - Свёрнутое во всплеск и в сводку «за время без связи» — строки
 *   `notification_fold_items` (шаг 190, `FoldStore`): при запуске они
 *   возвращаются с прежним сроком, сводка ушла — строки удаляются.
 * - Сводка «за время без связи» в Telegram — с кнопкой «Показать пропущенные»
 *   (шаг 218): её список событий сохраняет `MissedEventsService`.
 *
 * Тексты сообщений не логируются: в них ФИО.
 */
@Injectable()
export class NotificationRouter implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NotificationRouter.name);
  private buffer: Incoming[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  /** Цепочка обработки: пакеты и таймер — по одному. */
  private chain: Promise<void> = Promise.resolve();
  /** Ключи последних строк — отсечка повторов; `Set` помнит порядок вставки. */
  private readonly seen = new Set<string>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly stale = new Map<string, StaleBucket>();
  private readonly folder: BurstFolder;
  private readonly burstTargets = new Map<string, FoldTarget>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private failing = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: RuleIndex,
    private readonly personas: PersonasRepository,
    private readonly territories: TerritoriesRepository,
    private readonly photos: PassagePhotoStorage,
    private readonly outbox: NotificationOutbox,
    private readonly domainEvents: DomainEventsService,
    private readonly digest: MailDigest,
    private readonly folds: FoldStore,
    private readonly missed: MissedEventsService,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {
    this.folder = new BurstFolder({
      threshold: settings.burstThreshold,
      windowMs: settings.burstWindowMs,
      maxLines: settings.burstMaxLines,
    });
  }

  onModuleInit(): void {
    this.unsubscribes.push(
      this.domainEvents.on('journal.committed', ({ deviceId, rows }) => this.push({ kind: 'rows', deviceId, rows })),
      this.domainEvents.on('passage.decided', ({ outcomes }) => this.push({ kind: 'decided', outcomes })),
    );
    this.tickTimer = setInterval(() => void this.tick(), this.settings.tickMs);
    this.tickTimer.unref?.();
  }

  /** Накопленное до перезапуска — обратно в сводки; пакеты и тики ждут его в той же цепочке. */
  onApplicationBootstrap(): void {
    void this.enqueueWork(() => this.restore());
  }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
    if (this.batchTimer) clearTimeout(this.batchTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.batchTimer = null;
    this.tickTimer = null;
    this.buffer = [];
  }

  /** Обработать накопленное сейчас, не дожидаясь `batchMs` (тесты). */
  flush(): Promise<void> {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
    return this.enqueueWork(() => this.processBatch());
  }

  /**
   * Сводки и ожидания, срок которых наступил к `now`: забыть доступ без итога
   * датчика, отправить сводку старых событий и сводку всплеска. Таймер зовёт
   * раз в `tickMs`; тест — с моментом в будущем.
   */
  tick(now: number = Date.now()): Promise<void> {
    return this.enqueueWork(() => this.processDue(now));
  }

  /** Ждущих итога датчика (тесты и диагностика). */
  get waitingCount(): number {
    return this.waiting.size;
  }

  private push(item: Incoming): void {
    if (this.stopped) return;
    this.buffer.push(item);
    if (this.batchTimer) return;
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null;
      void this.enqueueWork(() => this.processBatch());
    }, this.settings.batchMs);
  }

  private enqueueWork(work: () => Promise<void>): Promise<void> {
    const run = this.chain.then(async () => {
      try {
        await work();
        if (this.failing) this.logger.log('Notification routing recovered');
        this.failing = false;
      } catch (error) {
        // Нет БД: события пакета теряются — как и пропущенные, пока процесс лежал (ADR-0032, п. 6).
        if (!this.failing) this.logger.error(`Notification routing failed: ${(error as Error)?.name ?? 'unknown'}`);
        this.failing = true;
      }
    });
    this.chain = run;
    return run;
  }

  private async processBatch(): Promise<void> {
    const items = this.buffer.splice(0);
    if (items.length === 0) return;
    const snapshot = await this.index.snapshot();
    const now = Date.now();
    const ready: Candidate[] = [];

    for (const item of items) {
      if (item.kind === 'decided') {
        for (const outcome of item.outcomes) {
          const key = rowKey(outcome.deviceId, outcome);
          const waiting = this.waiting.get(key);
          if (!waiting) continue;
          this.waiting.delete(key);
          if (outcome.outcome === 'confirmed') ready.push(waiting);
        }
        continue;
      }
      const device = snapshot.device(item.deviceId);
      for (const row of item.rows) {
        if (!this.remember(rowKey(item.deviceId, row))) continue;
        const triggers = classifyTerminalEvent(row) as TerminalTrigger[];
        if (triggers.length === 0) continue;
        const candidate: Candidate = { deviceId: item.deviceId, row, triggers };
        const since = device?.doorSensorSince ?? null;
        if (since !== null && isPassageCode(row.major, row.minor) && row.occurredAt >= since) {
          this.waiting.set(rowKey(item.deviceId, row), { ...candidate, expiresAt: now + this.settings.doorOutcomeWaitMs });
        } else {
          ready.push(candidate);
        }
      }
    }
    await this.deliver(ready, snapshot, now, null);
  }

  private async processDue(now: number): Promise<void> {
    const expired: Candidate[] = [];
    for (const [key, waiting] of this.waiting) {
      if (waiting.expiresAt > now) continue;
      this.waiting.delete(key);
      expired.push(waiting);
    }
    if (expired.length > 0) await this.deliver(expired, await this.index.snapshot(), now, 'noDoorOutcome');

    for (const [key, bucket] of this.stale) {
      if (bucket.flushAt > now) continue;
      this.stale.delete(key);
      const missedBatchId = await this.saveMissed(bucket, now);
      const id = this.outbox.enqueue({
        recipientId: bucket.recipientId,
        content: staleSummary(bucket, this.timeZone),
        source: bucket.source,
        createdAt: new Date(now),
        ...(missedBatchId !== null && { missedBatchId }),
      });
      // Текст сводки — уже в строках сообщения (шаг 185); не принято (остановка) — строки ждут запуска.
      if (id !== null) this.folds.consume(bucket.ids);
    }

    for (const summary of this.folder.due(now)) {
      const target = this.burstTargets.get(summary.key);
      const ids = summary.items.flatMap((item) => (item.id ? [item.id] : []));
      if (!target) {
        this.folds.consume(ids);
        continue;
      }
      const text = summarizeBurst(summary.items, this.timeZone, this.settings.burstMaxLines);
      const id = this.outbox.enqueue({
        recipientId: target.recipientId,
        content: {
          icon: '',
          title: text.title,
          lines: text.lines ?? [],
          at: new Date(now).toISOString(),
          late: false,
          priority: 'normal',
          trigger: null,
        },
        source: target.source,
        createdAt: new Date(now),
      });
      if (id !== null) this.folds.consume(ids);
    }
  }

  /**
   * Список сводки для кнопки «Показать пропущенные» (шаг 218) — только в
   * Telegram и только когда известны ключи всех событий. Не записался —
   * сводка уходит без кнопки.
   */
  private async saveMissed(bucket: StaleBucket, now: number): Promise<string | null> {
    if (!bucket.telegram || bucket.source.id === undefined || bucket.events.length !== bucket.count) return null;
    const batchId = Bun.randomUUIDv7();
    const saved = await this.missed.save(
      {
        batchId,
        ruleId: bucket.source.id,
        recipientId: bucket.recipientId,
        deviceId: bucket.deviceId,
        deviceName: bucket.deviceName,
        events: bucket.events,
      },
      new Date(now),
    );
    return saved ? batchId : null;
  }

  /**
   * Запуск (шаг 190): строки `burst` — обратно в `BurstFolder` режимом сводки
   * с прежним сроком, строки `stale` — в сводки «за время без связи». Правило —
   * по индексу, выключенное — имя из БД. БД не ответила — строки остаются в ней
   * до следующего запуска.
   */
  private async restore(): Promise<void> {
    const burst = await this.folds.loadPending('burst');
    const stale = await this.folds.loadPending('stale');
    if (burst.length === 0 && stale.length === 0) return;
    const snapshot = await this.index.snapshot();
    const names = await this.folds.ruleNames(
      [...burst, ...stale].map((item) => item.ruleId),
      (id) => snapshot.rules.find((rule) => rule.id === id)?.name,
    );
    const source = (ruleId: string): OutgoingNotification['source'] | null => {
      const label = names.get(ruleId);
      return label === undefined ? null : { kind: 'rule', id: ruleId, label };
    };

    const bursts = new Map<string, { since: number; items: BurstItem[] }>();
    for (const item of burst) {
      const target = source(item.ruleId);
      if (!target) continue;
      const key = `${item.ruleId}:${item.recipientId}`;
      this.burstTargets.set(key, { source: target, recipientId: item.recipientId });
      const since = item.dueAt.getTime() - this.settings.burstWindowMs;
      const entry = bursts.get(key) ?? { since, items: [] };
      entry.since = Math.min(entry.since, since);
      entry.items.push({
        id: item.id,
        at: item.occurredAt,
        line: item.text,
        passageLike: item.passageLike,
        priority: item.priority,
      });
      bursts.set(key, entry);
    }
    for (const [key, { since, items }] of bursts) this.folder.restore(key, since, items);

    // Канал получателя — по индексу; правило выключено — его сводка без кнопки.
    const telegram = new Set(
      snapshot.rules
        .flatMap((rule) => rule.recipients)
        .flatMap((recipient) => (recipient.channel === 'telegram' ? [recipient.id] : [])),
    );
    for (const item of stale) {
      const target = source(item.ruleId);
      if (!target || item.deviceId === undefined) continue;
      this.putStale(
        { source: target, recipientId: item.recipientId },
        item.deviceId,
        item.deviceName ?? '',
        telegram.has(item.recipientId),
        item.id,
        item.occurredAt,
        item.serialNo !== undefined && item.trigger !== undefined
          ? { occurredAt: item.occurredAt, serialNo: item.serialNo, trigger: item.trigger }
          : null,
        item.dueAt.getTime(),
      );
    }
  }

  /**
   * Сопоставление и отправка. `note` — не отправлять, а записать в журнал
   * отправки с этим кодом (доступ без итога датчика).
   */
  private async deliver(
    candidates: readonly Candidate[],
    snapshot: RuleSnapshot,
    now: number,
    note: DeliveryErrorCode | null,
  ): Promise<void> {
    const rank = new Map(snapshot.rules.map((rule, position) => [rule.id, position]));
    const plans = candidates
      .map((candidate) => ({
        candidate,
        // Правила по имени; внутри правила — триггеры по порядку кандидатов (приход раньше прохода).
        matches: candidate.triggers
          .flatMap((trigger) =>
            snapshot
              .rulesFor(trigger)
              .filter((rule) => this.matches(rule, candidate))
              .map((rule) => ({ rule, trigger })),
          )
          .sort((a, b) => rank.get(a.rule.id)! - rank.get(b.rule.id)!),
      }))
      .filter((plan) => plan.matches.length > 0);
    if (plans.length === 0) return;

    // Имена — одним запросом на пакет; удалённые сотрудники и скрытые зоны — тоже.
    const personaIds = plans.flatMap(({ candidate }) => (candidate.row.personaId ? [candidate.row.personaId] : []));
    const zoneIds = plans.flatMap(({ candidate }) =>
      [candidate.row.fromTerritoryId, candidate.row.toTerritoryId].filter((id): id is number => id !== null),
    );
    const personas = await this.personas.findNotificationNamesIncludingDeleted(this.prisma, personaIds);
    const zones = await this.territories.findNamesByIdsIncludingDeleted(this.prisma, zoneIds);
    const zoneName = (id: number | null) => (id === null ? null : (zones.get(id)?.name ?? `#${id}`));

    for (const { candidate, matches } of plans) {
      const { row } = candidate;
      const persona: NotificationPersona | null = row.personaId ? (personas.get(row.personaId) ?? null) : null;
      const deviceName = snapshot.device(candidate.deviceId)?.name ?? '';
      /** Получатель → правило, чьё сообщение он получит. */
      const delivered = new Map<string, string>();

      for (const { rule, trigger } of matches) {
        const event: NotificationEvent = {
          trigger,
          row,
          deviceName,
          persona,
          fromName: zoneName(row.fromTerritoryId),
          toName: zoneName(row.toTerritoryId),
        };
        const content = formatNotification(event, {
          now: new Date(now),
          timeZone: this.timeZone,
          lateAfterMs: this.settings.lateAfterMs,
        });
        const withPhoto = rule.attachPhoto && NOTIFICATION_TRIGGERS[trigger].photo;
        for (const recipient of rule.recipients) {
          const message: OutgoingNotification = {
            recipientId: recipient.id,
            content,
            ...(withPhoto && { photo: () => this.loadPhoto(row.photoKey), photoKey: row.photoKey }),
            source: ruleSource(rule),
            createdAt: new Date(now),
          };
          const first = delivered.get(recipient.id);
          if (first !== undefined) {
            // Тот же получатель по второму триггеру того же правила — не дубль, а то же сообщение.
            if (first !== rule.id) this.outbox.note(message, recipient, 'duplicate');
            continue;
          }
          delivered.set(recipient.id, rule.id);
          if (note !== null) {
            this.outbox.note(message, recipient, note);
            continue;
          }
          this.send(message, rule, recipient, event, candidate.deviceId, now);
        }
      }
    }
  }

  private send(
    message: OutgoingNotification,
    rule: IndexedRule,
    recipient: IndexedRecipient,
    event: NotificationEvent,
    deviceId: string,
    now: number,
  ): void {
    const occurredAt = event.row.occurredAt;
    if (now - occurredAt.getTime() > this.settings.staleAfterMs) {
      this.addStale(rule, recipient, deviceId, event, now);
      return;
    }
    // У почты — свои сводки (шаг 170): по настройке правила, а не по всплеску.
    if (recipient.channel === 'email') {
      const moved = event.row.fromTerritoryId !== null || event.row.toTerritoryId !== null;
      const photoKey = event.row.photoKey;
      this.digest.route(message, rule, recipient, {
        at: occurredAt,
        icon: message.content.icon,
        event: message.content.title,
        door: event.deviceName || null,
        direction: moved ? NOTIFICATION_MESSAGES.events.movement(event.fromName, event.toName) : null,
        ...(message.photo ? { photo: async () => (await this.photos.find(photoKey)) !== null, photoKey } : {}),
      });
      return;
    }
    // Всплеск сворачивается только в Telegram.
    if (recipient.channel === 'telegram') {
      const key = `${rule.id}:${recipient.id}`;
      const item = {
        id: Bun.randomUUIDv7(),
        at: occurredAt,
        line: formatBurstLine(event, this.timeZone),
        passageLike: event.trigger === 'arrival' || event.trigger === 'departure' || event.trigger === 'passage',
        priority: message.content.priority,
      };
      if (this.folder.offer(key, item, now) === 'folded') {
        this.burstTargets.set(key, { source: ruleSource(rule), recipientId: recipient.id });
        this.folds.add({
          id: item.id,
          kind: 'burst',
          ruleId: rule.id,
          recipientId: recipient.id,
          dueAt: new Date(this.folder.dueAt(key) ?? now + this.settings.burstWindowMs),
          occurredAt,
          priority: item.priority,
          icon: '',
          text: item.line,
          passageLike: item.passageLike,
        });
        return;
      }
    }
    this.outbox.enqueue(message);
  }

  private addStale(
    rule: IndexedRule,
    recipient: IndexedRecipient,
    deviceId: string,
    event: NotificationEvent,
    now: number,
  ): void {
    const id = Bun.randomUUIDv7();
    const { deviceName } = event;
    const at = event.row.occurredAt;
    const key: StaleEvent = { occurredAt: at, serialNo: event.row.serialNo, trigger: event.trigger };
    const bucket = this.putStale(
      { source: ruleSource(rule), recipientId: recipient.id },
      deviceId,
      deviceName,
      recipient.channel === 'telegram',
      id,
      at,
      key,
      now + this.settings.staleFlushMs,
    );
    this.folds.add({
      id,
      kind: 'stale',
      ruleId: rule.id,
      recipientId: recipient.id,
      deviceId,
      deviceName,
      dueAt: new Date(bucket.flushAt),
      occurredAt: at,
      priority: 'normal',
      icon: '',
      text: '',
      passageLike: false,
      serialNo: key.serialNo,
      trigger: key.trigger,
    });
  }

  /** Событие в сводку «за время без связи»; срок — у первого (после перезапуска — ранний из сохранённых). */
  private putStale(
    target: FoldTarget,
    deviceId: string,
    deviceName: string,
    telegram: boolean,
    id: string,
    at: Date,
    event: StaleEvent | null,
    flushAt: number,
  ): StaleBucket {
    const key = `${target.source.id}:${deviceId}:${target.recipientId}`;
    const bucket = this.stale.get(key);
    const events = event ? [event] : [];
    if (!bucket) {
      const created: StaleBucket = {
        ...target,
        deviceId,
        deviceName,
        telegram,
        ids: [id],
        events,
        count: 1,
        from: at,
        to: at,
        flushAt,
      };
      this.stale.set(key, created);
      return created;
    }
    bucket.ids.push(id);
    bucket.events.push(...events);
    bucket.count += 1;
    bucket.flushAt = Math.min(bucket.flushAt, flushAt);
    if (at < bucket.from) bucket.from = at;
    if (at > bucket.to) bucket.to = at;
    return bucket;
  }

  private matches(rule: IndexedRule, candidate: Candidate): boolean {
    const { row } = candidate;
    if (rule.personaIds && !(row.personaId !== null && rule.personaIds.has(row.personaId))) return false;
    // Подразделение — на момент прохода (колонка строки), с вложенными.
    if (rule.departmentIds && !(row.departmentId !== null && rule.departmentIds.has(row.departmentId))) return false;
    if (rule.deviceIds && !rule.deviceIds.has(candidate.deviceId)) return false;
    if (
      rule.territoryIds &&
      !(
        (row.fromTerritoryId !== null && rule.territoryIds.has(row.fromTerritoryId)) ||
        (row.toTerritoryId !== null && rule.territoryIds.has(row.toTerritoryId))
      )
    ) {
      return false;
    }
    if (rule.schedule && !isInsideSchedule(rule.schedule, row.occurredAt, this.timeZone)) return false;
    return true;
  }

  /** Новый ключ — `true`; повтор — `false`. Помнит последние `dedupSize`. */
  private remember(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > this.settings.dedupSize) this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  /** Кадр приходит потоком отдельно от строки: ждём файл до `photoWaitMs`; нет — уходит текст. */
  private async loadPhoto(key: PassagePhotoKey): Promise<Uint8Array | null> {
    const deadline = Date.now() + this.settings.photoWaitMs;
    for (;;) {
      const path = await this.photos.find(key);
      if (path !== null) return Bun.file(path).bytes();
      if (Date.now() >= deadline || this.stopped) return null;
      await Bun.sleep(this.settings.photoPollMs);
    }
  }
}

function rowKey(deviceId: string, row: { readonly occurredAt: Date; readonly serialNo: bigint }): string {
  return `${deviceId}:${row.occurredAt.getTime()}:${row.serialNo}`;
}

function ruleSource(rule: IndexedRule): OutgoingNotification['source'] {
  return { kind: 'rule', id: rule.id, label: rule.name };
}

/** «Получено 140 событий терминала «Склад» за время без связи (08:02–12:31)». */
function staleSummary(bucket: StaleBucket, timeZone: string): NotificationContent {
  const sameDay = zonedDateString(bucket.from, timeZone) === zonedDateString(bucket.to, timeZone);
  const format = (at: Date) => (sameDay ? hhmm(at, timeZone) : formatRangeTime(at, timeZone));
  return {
    icon: NOTIFICATION_MESSAGES.events.offlineIcon,
    title: NOTIFICATION_MESSAGES.events.offline(bucket.count, bucket.deviceName, format(bucket.from), format(bucket.to)),
    lines: [],
    at: bucket.to.toISOString(),
    late: false,
    priority: 'normal',
    trigger: null,
  };
}
