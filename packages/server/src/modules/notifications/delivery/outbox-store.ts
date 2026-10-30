import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { DeliverySourceKind, NotificationPriority } from '@reflex/shared';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import { PassagePhotoStorage, type PassagePhotoKey } from '../../devices/events/passage-photo-storage';
import {
  MAIL_DIGEST_MAX_ROWS,
  mailDigestLayout,
  type MailDigestEntry,
  type MailDigestLayout,
} from '../mail/mail-digest-layout';
import { NOTIFICATION_TIME_ZONE } from '../router/router-settings';
import type { OutgoingDocument, OutgoingNotification } from './delivery-types';
import { OUTBOX_CLOCK, type OutboxClock } from './outbox-clock';
import {
  OutboxRepository,
  type OutboxDigestItemRow,
  type OutboxDocumentRow,
  type OutboxMessageRow,
  type StoredOutboxRow,
} from './outbox.repository';

/** Сообщение, прочитанное из БД при запуске: id строки и само сообщение. */
export interface StoredMessage {
  readonly id: string;
  readonly message: OutgoingNotification;
}

/**
 * Копия неотправленного в БД (ADR-0035, п. 1–4): очередь сообщает, что
 * сообщение поставлено и что оно получило итог, хранилище решает, писать ли.
 */
export interface OutboxPersistence {
  /** Поставлено. */
  track(id: string, message: OutgoingNotification): void;
  /** Итог получен (доставлено, отклонено, получатель потерян, вытеснено). */
  settle(id: string): void;
  /** Остановка: записать всё сейчас. */
  flushAll(): Promise<void>;
  /** Запуск: всё, что ждало. */
  loadPending(): Promise<StoredMessage[]>;
}

/** DI-токен хранилища неотправленного. */
export const OUTBOX_STORE = Symbol('OUTBOX_STORE');

/** Хранилище, которое ничего не хранит: очередь без БД (тесты очереди). */
export const nullOutboxStore: OutboxPersistence = {
  track: () => undefined,
  settle: () => undefined,
  flushAll: async () => undefined,
  loadPending: async () => [],
};

export interface OutboxStoreSettings {
  /** Сообщение пишется, только если не ушло за это время с постановки; `0` — сразу. */
  readonly persistAfterMs: number;
  /** Период пачки записи и удаления. */
  readonly flushMs: number;
}

export const OUTBOX_STORE_SETTINGS = Symbol('OUTBOX_STORE_SETTINGS');
export const DEFAULT_OUTBOX_STORE_SETTINGS: OutboxStoreSettings = { persistAfterMs: 3_000, flushMs: 1_000 };

/**
 * Сохраняется: получателю из таблицы и без особого вида письма (код). Письмо-сводка
 * сохраняется, если собрано из строк `notification_fold_items` (`digestItemIds`,
 * шаг 190): таблица письма — в них, а не в копии сообщения.
 */
export function isPersistable(m: OutgoingNotification): boolean {
  if (m.recipientId === undefined) return false;
  return m.mail === undefined || (m.mail.kind === 'digest' && m.digestItemIds !== undefined);
}

/**
 * Сообщение глазами соседней записи: `saved` — в БД (или пишется в этой же
 * транзакции), `waiting` — ещё не записано, но может быть, `gone` — не будет.
 */
export type OutboxMessageState = 'saved' | 'waiting' | 'gone';

/**
 * Запись, идущая в той же транзакции, что и сообщения (шаг 189: строки
 * сводок, `FoldStore`): один тик — одна транзакция на носитель.
 */
export interface OutboxBatchPart {
  hasWork(stateOf: (outboxId: string) => OutboxMessageState): boolean;
  /** Внутри транзакции: после вставки сообщений, до их удаления. */
  write(tx: TransactionClient, stateOf: (outboxId: string) => OutboxMessageState): Promise<void>;
  /** Транзакция завершилась: `ok` — зафиксирована. */
  written(ok: boolean): void;
}

/** Что получает присоединённая запись: разбудить цикл пачек и записать сейчас. */
export interface OutboxBatchHandle {
  wake(): void;
  flush(): Promise<void>;
}

interface Tracked {
  readonly message: OutgoingNotification;
  /** `clock.now()` при `track`. */
  readonly trackedAt: number;
  state: 'waiting' | 'writing' | 'saved';
  /** Итог пришёл, пока строка писалась. */
  settled: boolean;
}

/**
 * Хранилище неотправленного (шаг 184, ADR-0035, п. 2): бережёт носитель —
 * сообщение, ушедшее быстрее `persistAfterMs`, в БД не пишется вовсе;
 * запись и удаление — пачкой раз в `flushMs`, таймер идёт, только пока есть
 * работа. Тексты, адреса и id чатов не логируются.
 */
@Injectable()
export class OutboxStore implements OutboxPersistence {
  private readonly logger = new Logger(OutboxStore.name);
  private readonly throttled: ThrottledLog;

  private readonly tracked = new Map<string, Tracked>();
  /** Записанные в БД, получившие итог: id сообщения → id его документа. */
  private readonly deletions = new Map<string, string | null>();
  /** Один PDF на всех получателей — одна строка документа. */
  private readonly documents = new WeakMap<OutgoingDocument, { id: string; saved: boolean }>();

  private readonly abort = new AbortController();
  private loop: Promise<void> | null = null;
  /** Записи идут по одной: тик и остановка не пишут одно и то же дважды. */
  private writes: Promise<void> = Promise.resolve();
  private closed = false;
  private part: OutboxBatchPart | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: OutboxRepository,
    @Inject(PassagePhotoStorage) private readonly photos: Pick<PassagePhotoStorage, 'find'>,
    @Inject(OUTBOX_CLOCK) private readonly clock: OutboxClock,
    @Inject(OUTBOX_STORE_SETTINGS) private readonly settings: OutboxStoreSettings,
    /** Пояс времени таблицы письма-сводки, собранного после перезапуска. */
    @Optional()
    @Inject(NOTIFICATION_TIME_ZONE)
    private readonly timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {
    this.throttled = new ThrottledLog(this.logger, undefined, () => this.clock.now());
  }

  track(id: string, message: OutgoingNotification): void {
    if (this.closed || !isPersistable(message)) return;
    this.tracked.set(id, { message, trackedAt: this.clock.now(), state: 'waiting', settled: false });
    this.wake();
  }

  settle(id: string): void {
    const entry = this.tracked.get(id);
    if (!entry) return;
    if (entry.state === 'writing') {
      entry.settled = true;
      return;
    }
    this.tracked.delete(id);
    if (entry.state === 'saved') {
      this.deletions.set(id, this.documentIdOf(entry.message));
      this.wake();
    }
  }

  async flushAll(): Promise<void> {
    this.closed = true;
    this.abort.abort();
    await this.loop;
    await this.write(true);
  }

  async loadPending(): Promise<StoredMessage[]> {
    const rows = await this.repository.findAll(this.prisma);
    // Документ с одним id — один объект на все сообщения.
    const documents = new Map<string, OutgoingDocument>();
    const now = this.clock.now();
    const stored: StoredMessage[] = [];
    for (const row of rows) {
      const message = await this.toMessage(row, documents);
      this.tracked.set(row.id, { message, trackedAt: now, state: 'saved', settled: false });
      stored.push({ id: row.id, message });
    }
    return stored;
  }

  /** Дождаться начатых записей: тесты на виртуальных часах читают БД после них. */
  whenWritten(): Promise<void> {
    return this.writes;
  }

  /** Присоединить запись, которая пойдёт в транзакции каждой пачки (одна на хранилище). */
  join(part: OutboxBatchPart): OutboxBatchHandle {
    if (this.part) throw new Error('Outbox batch part already joined');
    this.part = part;
    return { wake: () => this.wake(), flush: () => this.write(false) };
  }

  private hasWork(): boolean {
    if (this.deletions.size > 0) return true;
    for (const entry of this.tracked.values()) if (entry.state === 'waiting') return true;
    return this.part?.hasWork((id) => this.stateOf(id, null)) ?? false;
  }

  /**
   * Сообщение для соседней записи. `existing` — получатели, проверенные в
   * текущей транзакции: пишущееся сейчас с живым получателем уже `saved`;
   * вне транзакции (`null`) пишущееся — ещё `waiting`.
   */
  private stateOf(id: string, existing: ReadonlySet<string> | null): OutboxMessageState {
    const entry = this.tracked.get(id);
    if (!entry) return 'gone';
    if (entry.state === 'saved') return 'saved';
    if (entry.state === 'writing' && existing) {
      return existing.has(entry.message.recipientId as string) ? 'saved' : 'gone';
    }
    return 'waiting';
  }

  /** Запускает цикл пачек, если есть работа; по завершении — снова, если работа появилась. */
  private wake(): void {
    if (this.loop || this.closed || !this.hasWork()) return;
    this.loop = this.run().finally(() => {
      this.loop = null;
      this.wake();
    });
  }

  private async run(): Promise<void> {
    while (this.hasWork() && !this.abort.signal.aborted) {
      await this.clock.sleep(this.settings.flushMs, this.abort.signal);
      if (this.abort.signal.aborted) return;
      await this.write(false);
    }
  }

  private write(all: boolean): Promise<void> {
    this.writes = this.writes.then(() => this.writeBatch(all));
    return this.writes;
  }

  private async writeBatch(all: boolean): Promise<void> {
    const now = this.clock.now();
    const writing: [string, Tracked][] = [];
    for (const item of this.tracked) {
      const entry = item[1];
      if (entry.state !== 'waiting') continue;
      if (!all && now - entry.trackedAt < this.settings.persistAfterMs) continue;
      entry.state = 'writing';
      writing.push(item);
    }
    const deletions = [...this.deletions];
    const part = this.part?.hasWork((id) => this.stateOf(id, null)) ? this.part : null;
    if (writing.length === 0 && deletions.length === 0 && !part) return;

    let existing = new Set<string>();
    const newDocuments: OutgoingDocument[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        existing = await this.repository.existingRecipientIds(tx, [
          ...new Set(writing.map(([, entry]) => entry.message.recipientId as string)),
        ]);
        const messages: OutboxMessageRow[] = [];
        const documents: OutboxDocumentRow[] = [];
        for (const [id, entry] of writing) {
          if (!existing.has(entry.message.recipientId as string)) continue;
          const document = entry.message.document;
          let documentId: string | null = null;
          if (document) {
            const info = this.documentInfo(document);
            documentId = info.id;
            if (!info.saved && !newDocuments.includes(document)) {
              newDocuments.push(document);
              documents.push(toDocumentRow(info.id, document, entry.message.createdAt));
            }
          }
          messages.push(toMessageRow(id, entry.message, documentId));
        }
        const documentIds = [...new Set(deletions.flatMap(([, documentId]) => (documentId ? [documentId] : [])))];
        await this.repository.insertDocuments(tx, documents);
        await this.repository.insertMessages(tx, messages);
        // Строки сводок — после сообщений (привязка к только что записанному), до удаления.
        if (part) await part.write(tx, (id) => this.stateOf(id, existing));
        await this.repository.deleteMessages(
          tx,
          deletions.map(([id]) => id),
          documentIds,
        );
      });
    } catch (error) {
      part?.written(false);
      let lost = 0;
      for (const [id, entry] of writing) {
        if (entry.settled) this.tracked.delete(id);
        else {
          entry.state = 'waiting';
          lost += 1;
        }
      }
      const name = error instanceof Error ? error.name : 'unknown';
      this.throttled.warn('write', `Notification outbox not saved: ${name}`);
      if (all && lost > 0) this.logger.error(`Notification outbox: ${lost} pending messages lost on shutdown`);
      return;
    }

    part?.written(true);
    for (const [id, entry] of writing) {
      if (entry.settled) {
        this.tracked.delete(id);
        if (existing.has(entry.message.recipientId as string)) {
          this.deletions.set(id, this.documentIdOf(entry.message));
        }
      } else if (!existing.has(entry.message.recipientId as string)) {
        this.tracked.delete(id);
      } else {
        entry.state = 'saved';
      }
    }
    for (const document of newDocuments) this.documentInfo(document).saved = true;
    for (const [id] of deletions) this.deletions.delete(id);
    this.forgetDeletedDocuments(new Set(deletions.flatMap(([, documentId]) => (documentId ? [documentId] : []))));
  }

  /**
   * Документ удаляется из БД с последним записанным сообщением; если его ещё
   * ждёт незаписанное — при записи его нужно вставить заново.
   */
  private forgetDeletedDocuments(deletedIds: Set<string>): void {
    if (deletedIds.size === 0) return;
    const kept = new Set<string>();
    for (const entry of this.tracked.values()) {
      const id = entry.state === 'saved' ? this.documentIdOf(entry.message) : null;
      if (id) kept.add(id);
    }
    for (const entry of this.tracked.values()) {
      const document = entry.message.document;
      const info = document ? this.documents.get(document) : undefined;
      if (info && deletedIds.has(info.id) && !kept.has(info.id)) info.saved = false;
    }
  }

  private documentInfo(document: OutgoingDocument): { id: string; saved: boolean } {
    let info = this.documents.get(document);
    if (!info) {
      info = { id: Bun.randomUUIDv7(), saved: false };
      this.documents.set(document, info);
    }
    return info;
  }

  private documentIdOf(message: OutgoingNotification): string | null {
    return message.document ? (this.documents.get(message.document)?.id ?? null) : null;
  }

  private async toMessage(row: StoredOutboxRow, documents: Map<string, OutgoingDocument>): Promise<OutgoingNotification> {
    let document: OutgoingDocument | undefined;
    if (row.document) {
      document = documents.get(row.document.id);
      if (!document) {
        const { id, name, mime, bytes, verificationNumber, verificationUrl } = row.document;
        document = {
          name,
          mime,
          bytes,
          ...(verificationNumber !== null && {
            verification: { number: verificationNumber, url: verificationUrl },
          }),
        };
        documents.set(id, document);
        this.documents.set(document, { id, saved: true });
      }
    }
    const photoKey: PassagePhotoKey | null =
      row.photoDeviceId !== null && row.photoSerialNo !== null && row.photoDeviceTime !== null
        ? { deviceId: row.photoDeviceId, serialNo: row.photoSerialNo, deviceTime: row.photoDeviceTime }
        : null;
    return {
      recipientId: row.recipientId,
      content: {
        icon: row.icon,
        title: row.title,
        lines: row.lines,
        at: row.at.toISOString(),
        late: row.late,
        priority: row.priority as NotificationPriority,
        trigger: row.trigger,
      },
      source: {
        kind: row.sourceKind as DeliverySourceKind,
        ...(row.sourceId !== null && { id: row.sourceId }),
        label: row.sourceLabel,
      },
      createdAt: row.createdAt,
      ...(document && { document }),
      ...(row.missedBatchId !== null && { missedBatchId: row.missedBatchId }),
      ...(photoKey && { photoKey, photo: () => this.loadPhoto(photoKey) }),
      ...(row.digestItems.length > 0 && {
        mail: await this.digestLayout(row.sourceLabel, row.digestItems),
        digestItemIds: row.digestItems.map((item) => item.id),
      }),
    };
  }

  /**
   * Письмо-сводка после перезапуска (шаг 190): правило — `source.label`,
   * число и период — по всем привязанным строкам, таблица — первые 200 по
   * времени события; отметка кадра — есть ли файл сейчас.
   */
  private async digestLayout(ruleName: string, items: readonly OutboxDigestItemRow[]): Promise<MailDigestLayout> {
    const entries: MailDigestEntry[] = [];
    for (const item of items.slice(0, MAIL_DIGEST_MAX_ROWS)) {
      let photo = false;
      if (item.photoDeviceId !== null && item.photoSerialNo !== null && item.photoDeviceTime !== null) {
        try {
          photo =
            (await this.photos.find({
              deviceId: item.photoDeviceId,
              serialNo: item.photoSerialNo,
              deviceTime: item.photoDeviceTime,
            })) !== null;
        } catch {
          // Кадр не прочитался — отметки нет.
        }
      }
      entries.push({ at: item.occurredAt, icon: item.icon, event: item.text, door: item.door, direction: item.direction, photo });
    }
    return mailDigestLayout(
      ruleName,
      items.length,
      items[0]!.occurredAt,
      items.at(-1)!.occurredAt,
      entries,
      this.timeZone,
    );
  }

  /** Кадр уже на диске (сохранён до перезапуска) — без ожидания; нет файла — уходит текст. */
  private async loadPhoto(key: PassagePhotoKey): Promise<Uint8Array | null> {
    const path = await this.photos.find(key);
    return path === null ? null : Bun.file(path).bytes();
  }
}

function toMessageRow(id: string, message: OutgoingNotification, documentId: string | null): OutboxMessageRow {
  const { content, source, photoKey } = message;
  return {
    id,
    recipientId: message.recipientId as string,
    priority: content.priority,
    icon: content.icon,
    title: content.title,
    at: new Date(content.at),
    late: content.late,
    trigger: content.trigger,
    sourceKind: source.kind,
    sourceId: source.id ?? null,
    sourceLabel: source.label,
    createdAt: message.createdAt,
    photoDeviceId: photoKey?.deviceId ?? null,
    photoSerialNo: photoKey?.serialNo ?? null,
    photoDeviceTime: photoKey?.deviceTime ?? null,
    documentId,
    missedBatchId: message.missedBatchId ?? null,
    lines: content.lines,
  };
}

function toDocumentRow(id: string, document: OutgoingDocument, createdAt: Date): OutboxDocumentRow {
  return {
    id,
    name: document.name,
    mime: document.mime,
    bytes: document.bytes,
    verificationNumber: document.verification?.number ?? null,
    verificationUrl: document.verification?.url ?? null,
    createdAt,
  };
}
