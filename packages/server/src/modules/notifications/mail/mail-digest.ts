import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { EMAIL_ALWAYS_IMMEDIATE_TRIGGERS, NOTIFICATION_MESSAGES, type NotificationTrigger } from '@reflex/shared';
import { PassagePhotoStorage, type PassagePhotoKey } from '../../devices/events/passage-photo-storage';
import { FoldStore, type FoldItem } from '../delivery/fold-store';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { RuleIndex, type IndexedRecipient, type IndexedRule } from '../router/rule-index';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from '../router/router-settings';
import { MAIL_DIGEST_MAX_ROWS, mailDigestLayout, type MailDigestEntry } from './mail-digest-layout';

export { MAIL_DIGEST_MAX_ROWS } from './mail-digest-layout';

/** Событие для сводки: то, что попадёт в строку таблицы. */
export interface MailDigestItem {
  readonly at: Date;
  readonly icon: string;
  readonly event: string;
  readonly door: string | null;
  readonly direction: string | null;
  /** Есть ли кадр в журнале — проверяется при отправке сводки (кадр приходит позже строки). */
  readonly photo?: () => Promise<boolean>;
  /** Ключ кадра — в строку `notification_fold_items` (шаг 190): по нему кадр ищется после перезапуска. */
  readonly photoKey?: PassagePhotoKey;
}

/** Сводка одной пары (правило, получатель). */
interface Bucket {
  readonly rule: Pick<IndexedRule, 'id' | 'name'>;
  readonly recipientId: string;
  readonly items: MailDigestItem[];
  /** Строки `notification_fold_items` всех событий сводки, а не только попавших в таблицу. */
  readonly ids: string[];
  count: number;
  /** Первое и последнее событие — по всем, а не только по попавшим в строки. */
  fromAt: number;
  toAt: number;
  /** Срок: `email_digest_minutes` с первой записи. */
  flushAt: number;
}

/**
 * Сводки по почте (шаг 170; ADR-0034, п. 7). Сообщение правила для
 * получателя-почты уходит в сводку, если у правила `email_mode = 'digest'` и
 * триггер не из «всегда сразу» (пожар); сводка копится по паре (правило,
 * получатель) и уходит одним письмом через `email_digest_minutes` после первой
 * записи в ней. Иначе — сразу в очередь, как у Telegram.
 *
 * Сводка переживает перезапуск (шаг 190; ADR-0035, п. 9): каждое событие —
 * строка `notification_fold_items` (`FoldStore`, пачкой раз в секунду), при
 * запуске строки возвращаются в корзины с прежним сроком. Письмо-сводка —
 * сообщение очереди с `digestItemIds`: строки привязываются к его копии в БД,
 * а не копируются. Остановка сводки не отправляет — они уходят в свой срок.
 * Сводка всплеска Telegram (`BurstFolder`) почту не касается.
 */
@Injectable()
export class MailDigest implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailDigest.name);
  private readonly buckets = new Map<string, Bucket>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly outbox: NotificationOutbox,
    private readonly folds: FoldStore,
    private readonly index: RuleIndex,
    @Inject(PassagePhotoStorage) private readonly photos: Pick<PassagePhotoStorage, 'find'>,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), this.settings.tickMs);
    this.timer.unref?.();
  }

  /** Накопленное до перезапуска — обратно в корзины; тик ждёт его в той же цепочке. */
  onApplicationBootstrap(): void {
    this.chain = this.chain.then(() => this.restore());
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
    const bucket = this.bucketFor({ id: rule.id, name: rule.name }, recipient.id, item.at, now + rule.emailDigestMinutes * 60_000);
    const id = Bun.randomUUIDv7();
    this.folds.add({
      id,
      kind: 'digest',
      ruleId: rule.id,
      recipientId: recipient.id,
      dueAt: new Date(bucket.flushAt),
      occurredAt: item.at,
      priority: message.content.priority,
      icon: item.icon,
      text: item.event,
      ...(item.door !== null && { door: item.door }),
      ...(item.direction !== null && { direction: item.direction }),
      passageLike: false,
      ...(item.photoKey && { photoKey: item.photoKey }),
    });
    this.addItem(bucket, id, item);
  }

  /** Отправить сводки, срок которых наступил к `now`. Таймер — раз в `tickMs`; тест — с моментом в будущем. */
  tick(now: number = Date.now()): Promise<void> {
    const run = this.chain.then(async () => {
      const due = [...this.buckets.entries()].filter(([, bucket]) => bucket.flushAt <= now);
      for (const [key] of due) this.buckets.delete(key);
      for (const [, bucket] of due) {
        try {
          const id = this.outbox.enqueue(this.letter(bucket, await this.entries(bucket), now));
          // Не принято (остановка) — строки остаются в БД и вернутся в корзину после запуска.
          if (id !== null) this.folds.consume(bucket.ids, id);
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

  /**
   * Запуск: строки `digest` — в корзины с прежним сроком. Правило — по индексу,
   * выключенное — имя из БД: события случились, пока оно было включено.
   */
  private async restore(): Promise<void> {
    try {
      const items = await this.folds.loadPending('digest');
      if (items.length === 0) return;
      const snapshot = await this.index.snapshot();
      const names = await this.folds.ruleNames(
        items.map((item) => item.ruleId),
        (id) => snapshot.rules.find((rule) => rule.id === id)?.name,
      );
      for (const item of items) {
        const name = names.get(item.ruleId);
        if (name === undefined) continue;
        const bucket = this.bucketFor({ id: item.ruleId, name }, item.recipientId, item.occurredAt, item.dueAt.getTime());
        this.addItem(bucket, item.id, this.restoredItem(item));
      }
    } catch (error) {
      this.logger.error(`Mail digests not restored: ${(error as Error)?.name ?? 'unknown'}`);
    }
  }

  /** Корзина пары; пришедшее раньше восстановленного делит с ним корзину и ранний срок. */
  private bucketFor(rule: Pick<IndexedRule, 'id' | 'name'>, recipientId: string, at: Date, flushAt: number): Bucket {
    const key = `${rule.id}:${recipientId}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { rule, recipientId, items: [], ids: [], count: 0, fromAt: at.getTime(), toAt: at.getTime(), flushAt };
      this.buckets.set(key, bucket);
    }
    bucket.flushAt = Math.min(bucket.flushAt, flushAt);
    return bucket;
  }

  private addItem(bucket: Bucket, id: string, item: MailDigestItem): void {
    bucket.ids.push(id);
    bucket.count += 1;
    bucket.fromAt = Math.min(bucket.fromAt, item.at.getTime());
    bucket.toAt = Math.max(bucket.toAt, item.at.getTime());
    if (bucket.items.length < MAIL_DIGEST_MAX_ROWS) bucket.items.push(item);
  }

  private restoredItem(item: FoldItem): MailDigestItem {
    const photoKey = item.photoKey;
    return {
      at: item.occurredAt,
      icon: item.icon,
      event: item.text,
      door: item.door ?? null,
      direction: item.direction ?? null,
      ...(photoKey && { photoKey, photo: async () => (await this.photos.find(photoKey)) !== null }),
    };
  }

  private async entries(bucket: Bucket): Promise<MailDigestEntry[]> {
    const entries: MailDigestEntry[] = [];
    for (const item of bucket.items) {
      let photo = false;
      try {
        photo = item.photo ? await item.photo() : false;
      } catch {
        // Кадр не прочитался — отметки нет.
      }
      entries.push({ at: item.at, icon: item.icon, event: item.event, door: item.door, direction: item.direction, photo });
    }
    return entries;
  }

  private letter(bucket: Bucket, entries: readonly MailDigestEntry[], now: number): OutgoingNotification {
    const mail = mailDigestLayout(
      bucket.rule.name,
      bucket.count,
      new Date(bucket.fromAt),
      new Date(bucket.toAt),
      entries,
      this.timeZone,
    );
    return {
      recipientId: bucket.recipientId,
      content: {
        icon: '',
        title: NOTIFICATION_MESSAGES.mail.digest.subject(bucket.count, mail.from, mail.to),
        lines: [],
        at: new Date(now).toISOString(),
        late: false,
        priority: 'normal',
        trigger: null,
      },
      mail,
      digestItemIds: [...bucket.ids],
      source: { kind: 'rule', id: bucket.rule.id, label: bucket.rule.name },
      createdAt: new Date(now),
    };
  }
}
