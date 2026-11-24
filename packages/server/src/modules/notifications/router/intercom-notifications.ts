import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  intercomAnsweredText,
  intercomCallText,
  intercomMissedText,
  isInsideSchedule,
  type IntercomCallTextData,
  type NotificationContent,
  type NotificationPriority,
  type NotificationTextWithIcon,
  type NotificationTrigger,
} from '@reflex/shared';
import type { IntercomCallStateChanged } from '../../../common/events/domain-events.map';
import { AppConfigService } from '../../../config/app-config.service';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { IntercomSnapshotStore } from '../../intercom/missed/intercom-snapshot-store';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { MailDigest, type MailDigestItem } from '../mail/mail-digest';
import { RuleIndex, type IndexedRecipient, type IndexedRule, type RuleSnapshot } from './rule-index';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from './router-settings';
import { matchesPlace } from './system-notifications';

type Ringing = Extract<IntercomCallStateChanged, { state: 'ringing' }>;
type Answered = Extract<IntercomCallStateChanged, { state: 'answered' }>;
type Missed = Extract<IntercomCallStateChanged, { state: 'missed' }>;

/**
 * Сколько помнить вызов: звонок длится не больше ~65 с, а кадр нужен, пока
 * сообщение ждёт отправки. Пока канал лежит, очередь растёт — кадры в памяти
 * не должны расти вместе с ней (платы на 1–2 ГБ).
 */
export const INTERCOM_CALL_MEMORY_MS = 5 * 60_000;

interface Target {
  readonly rule: IndexedRule;
  readonly recipient: IndexedRecipient;
}

/** Вызов, о котором разосланы сообщения: кому они ушли и его кадр. Только память. */
interface NotifiedCall {
  readonly expiresAt: number;
  readonly targets: Map<string, Target>;
  snapshot: Promise<Uint8Array | null> | null;
}

/**
 * Вызовы домофона в рассылках (шаг 180; ADR-0042): `intercom.callStateChanged`
 * → сообщения по правилам `intercomCall` и `intercomMissed`.
 *
 * - `ringing` — тревога сразу; `missed` — обычное, письмо по режиму правила;
 *   `answered` — «Ответил(а) …» только тем, кому ушёл этот вызов.
 * - Фильтры — двери и зоны по размещению терминала, номера и расписание.
 *   Один получатель — одно сообщение (первое правило по имени).
 * - Кадр — снимок движка вызовов (шаг 217): второй раз терминал не снимается.
 *   Сообщение, сохранённое на диск очередью, после перезапуска уходит без кадра.
 * - Всё — в памяти; порядок состояний одного вызова держит одна цепочка.
 */
@Injectable()
export class IntercomNotifications implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomNotifications.name);
  private readonly calls = new Map<string, NotifiedCall>();
  private chain: Promise<void> = Promise.resolve();
  private unsubscribe: Unsubscribe | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private failing = false;
  private stopped = false;

  constructor(
    private readonly index: RuleIndex,
    private readonly outbox: NotificationOutbox,
    private readonly digest: MailDigest,
    private readonly domainEvents: DomainEventsService,
    private readonly snapshots: IntercomSnapshotStore,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): о вызовах не шлём — правила остаются в БД и не срабатывают.
    if (!this.config.intercomEnabled) return;
    this.unsubscribe = this.domainEvents.on('intercom.callStateChanged', (event) => void this.enqueueWork(() => this.handle(event)));
    this.timer = setInterval(() => void this.tick(), this.settings.tickMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.calls.clear();
  }

  /** Обработано всё, что уже пришло (тесты). */
  whenIdle(): Promise<void> {
    return this.chain;
  }

  /** Забыть вызовы, срок которых истёк к `now`: и адресатов, и кадр. Таймер — раз в `tickMs`. */
  tick(now: number = Date.now()): Promise<void> {
    return this.enqueueWork(async () => {
      for (const [callId, call] of this.calls) {
        if (call.expiresAt > now) continue;
        call.snapshot = null;
        this.calls.delete(callId);
      }
    });
  }

  private enqueueWork(work: () => Promise<void>): Promise<void> {
    const run = this.chain.then(async () => {
      if (this.stopped) return;
      try {
        await work();
        if (this.failing) this.logger.log('Intercom notifications recovered');
        this.failing = false;
      } catch (error) {
        // Нет БД: сообщение о вызове теряется, сам вызов идёт своим чередом.
        if (!this.failing) this.logger.error(`Intercom notifications failed: ${(error as Error)?.name ?? 'unknown'}`);
        this.failing = true;
      }
    });
    this.chain = run;
    return run;
  }

  private async handle(event: IntercomCallStateChanged): Promise<void> {
    if (event.state === 'ringing') await this.ringing(event);
    else if (event.state === 'answered') this.answered(event);
    else if (event.state === 'missed') await this.missed(event);
  }

  private async ringing(event: Ringing): Promise<void> {
    const content = toContent(intercomCallText(this.textData(event)), event.at, 'alarm', 'intercomCall');
    const call: NotifiedCall = {
      expiresAt: Date.now() + INTERCOM_CALL_MEMORY_MS,
      targets: new Map(),
      snapshot: event.snapshot,
    };
    this.calls.set(event.callId, call);
    const photo = (): Promise<Uint8Array | null> => call.snapshot ?? Promise.resolve(null);

    const delivered = this.fanOut(await this.index.snapshot(), 'intercomCall', event, (target) => ({
      recipientId: target.recipient.id,
      content,
      ...(target.rule.attachPhoto && event.snapshot ? { photo } : {}),
      source: ruleSource(target.rule),
      createdAt: new Date(),
    }));
    for (const target of delivered) call.targets.set(target.recipient.id, target);
  }

  private async missed(event: Missed): Promise<void> {
    const text = intercomMissedText({ ...this.textData(event), ringSeconds: event.ringSeconds });
    const content = toContent(text, event.at, 'normal', 'intercomMissed');
    const load = async (): Promise<Uint8Array | null> => this.snapshots.read(event.missedCallId, event.occurredAt);

    this.fanOut(
      await this.index.snapshot(),
      'intercomMissed',
      event,
      (target) => ({
        recipientId: target.recipient.id,
        content,
        ...(target.rule.attachPhoto && event.hasSnapshot ? { photo: load } : {}),
        source: ruleSource(target.rule),
        createdAt: new Date(),
      }),
      // В сводке кадры не вкладываются: только отметка, что он есть в журнале.
      event.hasSnapshot ? { photo: async () => true } : {},
    );
  }

  /** «Ответил(а) …» — тем, кому ушёл этот вызов; без него — тишина. Письмо тоже сразу: `trigger` у него вызовной. */
  private answered(event: Answered): void {
    const call = this.calls.get(event.callId);
    if (!call || call.targets.size === 0) return;
    const text = intercomAnsweredText({ ...this.textData(event), byName: event.byName });
    const content = toContent(text, event.at, 'normal', 'intercomCall');
    for (const target of call.targets.values()) {
      this.route(
        { recipientId: target.recipient.id, content, source: ruleSource(target.rule), createdAt: new Date() },
        target,
        event,
        {},
      );
    }
    // Ответ бывает один; повтор события не повторит сообщение.
    call.targets.clear();
  }

  /** Правила триггера, совпавшие с вызовом: первому по имени — сообщение, остальным — «дубль» в журнале. */
  private fanOut(
    snapshot: RuleSnapshot,
    trigger: NotificationTrigger,
    event: IntercomCallStateChanged,
    message: (target: Target) => OutgoingNotification,
    digestItem: Pick<MailDigestItem, 'photo'> = {},
  ): Target[] {
    const device = snapshot.device(event.deviceId);
    const delivered = new Map<string, Target>();
    for (const rule of snapshot.rulesFor(trigger)) {
      if (device && !matchesPlace(rule, event.deviceId, device)) continue;
      if (!device && (rule.deviceIds || rule.territoryIds)) continue;
      if (rule.numberIds && !(event.numberId !== null && rule.numberIds.has(event.numberId))) continue;
      if (rule.schedule && !isInsideSchedule(rule.schedule, event.at, this.timeZone)) continue;
      for (const recipient of rule.recipients) {
        const target = { rule, recipient };
        if (delivered.has(recipient.id)) {
          this.outbox.note(message(target), recipient, 'duplicate');
          continue;
        }
        delivered.set(recipient.id, target);
        this.route(message(target), target, event, digestItem);
      }
    }
    return [...delivered.values()];
  }

  private route(
    message: OutgoingNotification,
    { rule, recipient }: Target,
    event: IntercomCallStateChanged,
    digestItem: Pick<MailDigestItem, 'photo'>,
  ): void {
    this.digest.route(message, rule, recipient, {
      at: event.at,
      icon: message.content.icon,
      event: message.content.title,
      door: event.deviceName || null,
      direction: null,
      ...digestItem,
    });
  }

  private textData(event: IntercomCallStateChanged): IntercomCallTextData {
    return {
      number: event.numberValue,
      numberName: event.numberName,
      deviceName: event.deviceName,
      at: event.at,
      timeZone: this.timeZone,
    };
  }
}

function toContent(
  text: NotificationTextWithIcon,
  at: Date,
  priority: NotificationPriority,
  trigger: NotificationTrigger,
): NotificationContent {
  return { icon: text.icon, title: text.title, lines: text.lines, at: at.toISOString(), late: false, priority, trigger };
}

function ruleSource(rule: IndexedRule): OutgoingNotification['source'] {
  return { kind: 'rule', id: rule.id, label: rule.name };
}
