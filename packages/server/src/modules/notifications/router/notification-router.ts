import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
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
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { MailDigest } from '../mail/mail-digest';
import { BurstFolder, summarizeBurst } from './burst-folder';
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

/** Старые события одного правила с одного терминала одному получателю — одна сводка. */
interface StaleBucket {
  readonly rule: IndexedRule;
  readonly recipient: IndexedRecipient;
  readonly deviceName: string;
  count: number;
  from: Date;
  to: Date;
  readonly flushAt: number;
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
 *
 * Тексты сообщений не логируются: в них ФИО.
 */
@Injectable()
export class NotificationRouter implements OnModuleInit, OnModuleDestroy {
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
  private readonly burstTargets = new Map<string, { readonly rule: IndexedRule; readonly recipient: IndexedRecipient }>();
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
      this.outbox.enqueue({
        recipientId: bucket.recipient.id,
        content: staleSummary(bucket, this.timeZone),
        source: ruleSource(bucket.rule),
        createdAt: new Date(now),
      });
    }

    for (const summary of this.folder.due(now)) {
      const target = this.burstTargets.get(summary.key);
      if (!target) continue;
      const text = summarizeBurst(summary.items, this.timeZone, this.settings.burstMaxLines);
      this.outbox.enqueue({
        recipientId: target.recipient.id,
        content: {
          icon: '',
          title: text.title,
          lines: text.lines ?? [],
          at: new Date(now).toISOString(),
          late: false,
          priority: 'normal',
          trigger: null,
        },
        source: ruleSource(target.rule),
        createdAt: new Date(now),
      });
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
      this.addStale(rule, recipient, deviceId, event.deviceName, occurredAt, now);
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
        ...(message.photo ? { photo: async () => (await this.photos.find(photoKey)) !== null } : {}),
      });
      return;
    }
    // Всплеск сворачивается только в Telegram.
    if (recipient.channel === 'telegram') {
      const key = `${rule.id}:${recipient.id}`;
      const verdict = this.folder.offer(
        key,
        {
          at: occurredAt,
          line: formatBurstLine(event, this.timeZone),
          passageLike: event.trigger === 'arrival' || event.trigger === 'departure' || event.trigger === 'passage',
          priority: message.content.priority,
        },
        now,
      );
      if (verdict === 'folded') {
        this.burstTargets.set(key, { rule, recipient });
        return;
      }
    }
    this.outbox.enqueue(message);
  }

  private addStale(
    rule: IndexedRule,
    recipient: IndexedRecipient,
    deviceId: string,
    deviceName: string,
    at: Date,
    now: number,
  ): void {
    const key = `${rule.id}:${deviceId}:${recipient.id}`;
    const bucket = this.stale.get(key);
    if (!bucket) {
      this.stale.set(key, { rule, recipient, deviceName, count: 1, from: at, to: at, flushAt: now + this.settings.staleFlushMs });
      return;
    }
    bucket.count += 1;
    if (at < bucket.from) bucket.from = at;
    if (at > bucket.to) bucket.to = at;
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
