import { Injectable, Logger } from '@nestjs/common';
import type { NotificationPriority } from '@reflex/shared';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import type { PassagePhotoKey } from '../../devices/events/passage-photo-storage';
import { FoldRepository, type FoldItemRow } from './fold.repository';
import { OutboxStore, type OutboxBatchHandle, type OutboxMessageState } from './outbox-store';

/** Вид сводки: письмо почты, всплеск Telegram, «за время без связи». */
export type FoldKind = 'digest' | 'burst' | 'stale';

/**
 * Событие, ждущее сводки. Что кладёт каждый вид — шаг 189: `digest` — название
 * события, дверь, направление, ключ кадра; `burst` — строка сводки и признак
 * прохода; `stale` — устройство (`text` пуст), номер события и триггер (шаг 218).
 */
export interface FoldItem {
  readonly id: string;
  readonly kind: FoldKind;
  readonly ruleId: string;
  readonly recipientId: string;
  readonly deviceId?: string;
  readonly deviceName?: string;
  /** Срок сводки. */
  readonly dueAt: Date;
  readonly occurredAt: Date;
  readonly priority: NotificationPriority;
  readonly icon: string;
  readonly text: string;
  readonly door?: string;
  readonly direction?: string;
  readonly passageLike: boolean;
  readonly photoKey?: PassagePhotoKey;
  /** Только `stale` (шаг 218): ключ события терминала для кнопки «Показать пропущенные». */
  readonly serialNo?: bigint;
  readonly trigger?: string;
}

interface Entry {
  /** Пока не записано; у записанного не хранится. */
  item: FoldItem | null;
  state: 'pending' | 'writing' | 'saved';
  /** Сводка собрана: `attachTo` — id сообщения очереди, `null` — просто удалить. */
  consumed: { readonly attachTo: string | null } | null;
}

/** Что пачка сделала со строками — разбирается после транзакции. */
interface Batch {
  readonly inserted: string[];
  /** Вставлять не стали: правило или получатель удалены. */
  readonly dropped: string[];
  /** Привязаны или удалены — из памяти долой. */
  readonly finished: string[];
}

/**
 * Накопленное для сводок в БД (шаг 189, ADR-0035, п. 9). Без отсрочки, в
 * отличие от сообщений: строка ждёт сводки минимум 30 с — пишется на ближайшем
 * тике `OutboxStore`, в той же транзакции, что и сообщения. Сборка сводки
 * (`consume`) удаляет строки или привязывает их к сообщению очереди: тогда они
 * удаляются вместе с ним. Тексты и имена не логируются.
 */
@Injectable()
export class FoldStore {
  private readonly logger = new Logger(FoldStore.name);
  private readonly entries = new Map<string, Entry>();
  private readonly handle: OutboxBatchHandle;
  private batch: Batch | null = null;
  private closed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: FoldRepository,
    outbox: OutboxStore,
  ) {
    this.handle = outbox.join({
      hasWork: (stateOf) => this.hasWork(stateOf),
      write: (tx, stateOf) => this.write(tx, stateOf),
      written: (ok) => this.written(ok),
    });
  }

  /** В пачку ближайшего тика. */
  add(item: FoldItem): void {
    if (this.closed) return;
    this.entries.set(item.id, { item, state: 'pending', consumed: null });
    this.handle.wake();
  }

  /**
   * Сборка сводки: строки уже в БД — удалить (или привязать к сообщению
   * `attachTo`), ещё нет — забыть. Привязка ждёт записи сообщения; ушло оно
   * быстрее, чем записалось, — строки удаляются.
   */
  consume(ids: readonly string[], attachTo?: string): void {
    let saved = false;
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      if (entry.state === 'pending') {
        this.entries.delete(id);
        continue;
      }
      entry.consumed = { attachTo: attachTo ?? null };
      if (entry.state === 'saved') saved = true;
    }
    if (saved) this.handle.wake();
  }

  /** Остановка: записать пачку сейчас; новое больше не принимается. */
  async flushAll(): Promise<void> {
    this.closed = true;
    await this.handle.flush();
  }

  /** Запуск: ждущее сводки — не привязанное к сообщению, по времени события; `kind` — только этого вида. */
  async loadPending(kind?: FoldKind): Promise<FoldItem[]> {
    const rows = await this.repository.findPending(this.prisma, kind);
    return rows.map((row) => {
      const item = toItem(row);
      this.entries.set(item.id, { item: null, state: 'saved', consumed: null });
      return item;
    });
  }

  /**
   * Имена правил для восстановленного (шаг 190): из индекса правил (`known`),
   * недостающие (правило выключено) — одним запросом. Удалённое правило унесло
   * свои строки каскадом, его имени не будет.
   */
  async ruleNames(ids: readonly string[], known: (id: string) => string | undefined): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const missing: string[] = [];
    for (const id of new Set(ids)) {
      const name = known(id);
      if (name === undefined) missing.push(id);
      else names.set(id, name);
    }
    for (const [id, name] of await this.repository.ruleNames(this.prisma, missing)) names.set(id, name);
    return names;
  }

  private hasWork(stateOf: (outboxId: string) => OutboxMessageState): boolean {
    for (const entry of this.entries.values()) {
      if (entry.state === 'pending') return true;
      // Привязка к ещё не записанному сообщению ждёт его тика, а не своего.
      if (entry.state === 'saved' && entry.consumed) {
        const target = entry.consumed.attachTo;
        if (target === null || stateOf(target) !== 'waiting') return true;
      }
    }
    return false;
  }

  /** Внутри транзакции `OutboxStore`: строки → привязка → удаление. */
  private async write(tx: TransactionClient, stateOf: (outboxId: string) => OutboxMessageState): Promise<void> {
    const pending: FoldItem[] = [];
    const attach = new Map<string, string[]>();
    const remove: string[] = [];
    for (const [id, entry] of this.entries) {
      if (entry.state === 'pending' && entry.item) {
        entry.state = 'writing';
        pending.push(entry.item);
      } else if (entry.state === 'saved' && entry.consumed) {
        const target = entry.consumed.attachTo;
        const state = target === null ? 'gone' : stateOf(target);
        if (state === 'waiting') continue;
        if (state === 'saved') attach.set(target as string, [...(attach.get(target as string) ?? []), id]);
        else remove.push(id);
      }
    }

    const rules = await this.repository.existingRuleIds(tx, [...new Set(pending.map((item) => item.ruleId))]);
    const liveRecipients = await this.repository.existingRecipientIds(tx, [
      ...new Set(pending.map((item) => item.recipientId)),
    ]);
    const rows: FoldItemRow[] = [];
    const dropped: string[] = [];
    for (const item of pending) {
      if (rules.has(item.ruleId) && liveRecipients.has(item.recipientId)) rows.push(toRow(item));
      else dropped.push(item.id);
    }
    // Сообщение могли удалить каскадом вместе с получателем — FK отверг бы привязку.
    const targets = await this.repository.existingOutboxIds(tx, [...attach.keys()]);
    for (const [target, ids] of attach) {
      if (targets.has(target)) continue;
      remove.push(...ids);
      attach.delete(target);
    }

    await this.repository.insertItems(tx, rows);
    for (const [target, ids] of attach) await this.repository.attachItems(tx, target, ids);
    await this.repository.deleteItems(tx, remove);
    this.batch = {
      inserted: rows.map((row) => row.id),
      dropped,
      finished: [...[...attach.values()].flat(), ...remove],
    };
  }

  private written(ok: boolean): void {
    const batch = this.batch;
    this.batch = null;
    if (!ok || !batch) {
      // Не записалось: вставляемое — обратно в пачку, собранное за время записи — забыть.
      for (const [id, entry] of this.entries) {
        if (entry.state !== 'writing') continue;
        if (entry.consumed) this.entries.delete(id);
        else entry.state = 'pending';
      }
      if (!ok) this.logger.warn('Notification fold items not saved; retrying with the next batch');
      return;
    }
    for (const id of batch.dropped) this.entries.delete(id);
    for (const id of batch.finished) this.entries.delete(id);
    for (const id of batch.inserted) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      entry.state = 'saved';
      entry.item = null;
    }
    // Собранное за время записи — следующей пачкой.
    this.handle.wake();
  }
}

function toRow(item: FoldItem): FoldItemRow {
  return {
    id: item.id,
    kind: item.kind,
    ruleId: item.ruleId,
    recipientId: item.recipientId,
    deviceId: item.deviceId ?? null,
    deviceName: item.deviceName ?? null,
    dueAt: item.dueAt,
    occurredAt: item.occurredAt,
    priority: item.priority,
    icon: item.icon,
    text: item.text,
    door: item.door ?? null,
    direction: item.direction ?? null,
    passageLike: item.passageLike,
    photoDeviceId: item.photoKey?.deviceId ?? null,
    photoSerialNo: item.photoKey?.serialNo ?? null,
    photoDeviceTime: item.photoKey?.deviceTime ?? null,
    serialNo: item.serialNo ?? null,
    trigger: item.trigger ?? null,
  };
}

function toItem(row: FoldItemRow): FoldItem {
  return {
    id: row.id,
    kind: row.kind as FoldKind,
    ruleId: row.ruleId,
    recipientId: row.recipientId,
    ...(row.deviceId !== null && { deviceId: row.deviceId }),
    ...(row.deviceName !== null && { deviceName: row.deviceName }),
    dueAt: row.dueAt,
    occurredAt: row.occurredAt,
    priority: row.priority as NotificationPriority,
    icon: row.icon,
    text: row.text,
    ...(row.door !== null && { door: row.door }),
    ...(row.direction !== null && { direction: row.direction }),
    passageLike: row.passageLike,
    ...(row.photoDeviceId !== null &&
      row.photoSerialNo !== null &&
      row.photoDeviceTime !== null && {
        photoKey: { deviceId: row.photoDeviceId, serialNo: row.photoSerialNo, deviceTime: row.photoDeviceTime },
      }),
    ...(row.serialNo !== null && row.trigger !== null && { serialNo: row.serialNo, trigger: row.trigger }),
  };
}
