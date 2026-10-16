import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  EMAIL_ALWAYS_IMMEDIATE_TRIGGERS,
  NOTIFICATION_MESSAGES,
  zonedDateString,
  type NotificationTrigger,
} from '@reflex/shared';
import { NotificationOutbox, type MailDigestRow, type OutgoingNotification } from '../delivery/notification-outbox';
import { formatEventTime, formatRangeTime, hhmm, hhmmss } from '../router/format-notification';
import type { IndexedRecipient, IndexedRule } from '../router/rule-index';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from '../router/router-settings';

/** Строк в письме-сводке; остальные — «и ещё N». */
export const MAIL_DIGEST_MAX_ROWS = 200;

/** Событие для сводки: то, что попадёт в строку таблицы. */
export interface MailDigestItem {
  readonly at: Date;
  readonly icon: string;
  readonly event: string;
  readonly door: string | null;
  readonly direction: string | null;
  /** Есть ли кадр в журнале — проверяется при отправке сводки (кадр приходит позже строки). */
  readonly photo?: () => Promise<boolean>;
}

/** Сводка одной пары (правило, получатель). */
interface Bucket {
  readonly rule: Pick<IndexedRule, 'id' | 'name'>;
  readonly recipientId: string;
  readonly items: MailDigestItem[];
  count: number;
  /** Первое и последнее событие — по всем, а не только по попавшим в строки. */
  fromAt: number;
  toAt: number;
  /** Срок: `email_digest_minutes` с первой записи. */
  readonly flushAt: number;
}

/**
 * Сводки по почте (шаг 170; ADR-0034, п. 7). Сообщение правила для
 * получателя-почты уходит в сводку, если у правила `email_mode = 'digest'` и
 * триггер не из «всегда сразу» (пожар); сводка копится по паре (правило,
 * получатель) и уходит одним письмом через `email_digest_minutes` после первой
 * записи в ней. Иначе — сразу в очередь, как у Telegram.
 *
 * Всё в памяти. На остановке ждущие сводки ставятся в очередь сразу, с
 * приоритетом `alarm` — очередь досылает их те же 5 с, что и тревоги.
 * Сводка всплеска Telegram (`BurstFolder`) почту не касается.
 */
@Injectable()
export class MailDigest implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailDigest.name);
  private readonly buckets = new Map<string, Bucket>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly outbox: NotificationOutbox,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  onModuleInit(): void {
    this.outbox.onStopping(() => this.flushOnStop());
    this.timer = setInterval(() => void this.tick(), this.settings.tickMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Сообщение правила получателю: почте со сводкой — в сводку, остальным — в
   * очередь. `item` — строка сводки для этого же события.
   */
  route(
    message: OutgoingNotification,
    rule: Pick<IndexedRule, 'id' | 'name' | 'emailMode' | 'emailDigestMinutes'>,
    recipient: IndexedRecipient,
    item: MailDigestItem,
    now: number = Date.now(),
  ): void {
    const trigger = message.content.trigger as NotificationTrigger | null;
    const digest =
      recipient.channel === 'email' &&
      rule.emailMode === 'digest' &&
      !(trigger !== null && EMAIL_ALWAYS_IMMEDIATE_TRIGGERS.has(trigger));
    if (!digest) {
      this.outbox.enqueue(message);
      return;
    }
    const key = `${rule.id}:${recipient.id}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        rule: { id: rule.id, name: rule.name },
        recipientId: recipient.id,
        items: [],
        count: 0,
        fromAt: item.at.getTime(),
        toAt: item.at.getTime(),
        flushAt: now + rule.emailDigestMinutes * 60_000,
      };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    bucket.fromAt = Math.min(bucket.fromAt, item.at.getTime());
    bucket.toAt = Math.max(bucket.toAt, item.at.getTime());
    if (bucket.items.length < MAIL_DIGEST_MAX_ROWS) bucket.items.push(item);
  }

  /** Отправить сводки, срок которых наступил к `now`. Таймер — раз в `tickMs`; тест — с моментом в будущем. */
  tick(now: number = Date.now()): Promise<void> {
    const run = this.chain.then(async () => {
      const due = [...this.buckets.entries()].filter(([, bucket]) => bucket.flushAt <= now);
      for (const [key] of due) this.buckets.delete(key);
      for (const [, bucket] of due) {
        try {
          this.outbox.enqueue(this.letter(bucket, await this.rows(bucket), now, 'normal'));
        } catch (error) {
          this.logger.error(`Mail digest failed: ${(error as Error)?.name ?? 'unknown'}`);
        }
      }
    });
    this.chain = run;
    return run;
  }

  /** Ждущих сводок (тесты). */
  get pendingCount(): number {
    return this.buckets.size;
  }

  /** Остановка: всё ждущее — сразу, без проверки кадров (её некогда ждать). */
  private flushOnStop(): void {
    const now = Date.now();
    for (const bucket of this.buckets.values()) {
      const rows = bucket.items.map((item) => this.row(item, bucket, false));
      this.outbox.enqueue(this.letter(bucket, rows, now, 'alarm'));
    }
    this.buckets.clear();
  }

  private async rows(bucket: Bucket): Promise<MailDigestRow[]> {
    const rows: MailDigestRow[] = [];
    for (const item of bucket.items) {
      let photo = false;
      try {
        photo = item.photo ? await item.photo() : false;
      } catch {
        // Кадр не прочитался — отметки нет.
      }
      rows.push(this.row(item, bucket, photo));
    }
    return rows;
  }

  private row(item: MailDigestItem, bucket: Bucket, photo: boolean): MailDigestRow {
    return {
      time: this.sameDay(bucket) ? hhmmss(item.at, this.timeZone) : formatEventTime(item.at, this.timeZone),
      icon: item.icon,
      event: item.event,
      door: item.door,
      direction: item.direction,
      photo,
    };
  }

  private letter(
    bucket: Bucket,
    rows: readonly MailDigestRow[],
    now: number,
    priority: 'normal' | 'alarm',
  ): OutgoingNotification {
    const { from, to } = this.range(bucket);
    const D = NOTIFICATION_MESSAGES.mail.digest;
    return {
      recipientId: bucket.recipientId,
      content: {
        icon: '',
        title: D.subject(bucket.count, from, to),
        lines: [],
        at: new Date(now).toISOString(),
        late: false,
        priority,
        trigger: null,
      },
      mail: { kind: 'digest', ruleName: bucket.rule.name, count: bucket.count, from, to, rows },
      source: { kind: 'rule', id: bucket.rule.id, label: bucket.rule.name },
      createdAt: new Date(now),
    };
  }

  /** «14:00–14:05» по событиям сводки; разные сутки — с датами. */
  private range(bucket: Bucket): { from: string; to: string } {
    const from = new Date(bucket.fromAt);
    const to = new Date(bucket.toAt);
    const format = this.sameDay(bucket) ? hhmm : formatRangeTime;
    return { from: format(from, this.timeZone), to: format(to, this.timeZone) };
  }

  private sameDay(bucket: Bucket): boolean {
    return zonedDateString(new Date(bucket.fromAt), this.timeZone) === zonedDateString(new Date(bucket.toAt), this.timeZone);
  }
}
