import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';

/** Строка `notification_missed_events` — как её пишет сервис. */
export interface MissedEventRow {
  batchId: string;
  ruleId: string;
  recipientId: string;
  deviceId: string;
  deviceName: string;
  occurredAt: Date;
  serialNo: bigint;
  trigger: string;
  createdAt: Date;
}

/** Строка списка с правилом: от его имени и настройки кадра уходят сообщения. */
export interface MissedEventWithRule extends MissedEventRow {
  rule: { name: string; attachPhoto: boolean };
}

/** Строка `events` терминала — то, из чего заново собирается сообщение. */
export interface MissedTerminalRow {
  occurredAt: Date;
  serialNo: bigint | null;
  /** Вид события (ADR-0049); `NULL` бывает только у записи аудита — её здесь нет. */
  kind: string | null;
  personaId: string | null;
  departmentId: string | null;
  fromTerritoryId: number | null;
  toTerritoryId: number | null;
  cardNo: string | null;
  deviceUserName: string | null;
  receivedAt: Date | null;
  deviceReportedAt: Date | null;
}

/**
 * Список пропущенных под кнопкой сводки «за время без связи» (шаг 218) и чтение
 * его событий из журнала `events`. Записи аудита нет — транзакция не нужна.
 */
@Injectable()
export class MissedEventsRepository {
  async insert(db: PrismaLike, rows: readonly MissedEventRow[]): Promise<void> {
    if (rows.length === 0) return;
    await db.notificationMissedEvent.createMany({ data: [...rows] });
  }

  /** Список получателя не старше `notBefore`, по времени события. */
  findBatch(db: PrismaLike, batchId: string, recipientId: string, notBefore: Date): Promise<MissedEventWithRule[]> {
    return db.notificationMissedEvent.findMany({
      where: { batchId, recipientId, createdAt: { gte: notBefore } },
      include: { rule: { select: { name: true, attachPhoto: true } } },
      orderBy: [{ occurredAt: 'asc' }, { serialNo: 'asc' }],
    });
  }

  /** Кнопка нажата: список удаляется. Вернуло 0 — его уже забрало другое нажатие. */
  async deleteBatch(db: PrismaLike, batchId: string, recipientId: string): Promise<number> {
    const { count } = await db.notificationMissedEvent.deleteMany({ where: { batchId, recipientId } });
    return count;
  }

  async deleteCreatedBefore(db: PrismaLike, before: Date): Promise<number> {
    const { count } = await db.notificationMissedEvent.deleteMany({ where: { createdAt: { lt: before } } });
    return count;
  }

  /**
   * События терминала по ключу (device_id, occurred_at, serial_no) — unique-индекс
   * `events`; `occurred_at` в условии отсекает партиции.
   */
  findTerminalRows(
    db: PrismaLike,
    deviceId: string,
    keys: readonly { occurredAt: Date; serialNo: bigint }[],
  ): Promise<MissedTerminalRow[]> {
    if (keys.length === 0) return Promise.resolve([]);
    return db.event.findMany({
      where: {
        deviceId,
        type: null,
        OR: keys.map((key) => ({ occurredAt: key.occurredAt, serialNo: key.serialNo })),
      },
      select: {
        occurredAt: true,
        serialNo: true,
        kind: true,
        personaId: true,
        departmentId: true,
        fromTerritoryId: true,
        toTerritoryId: true,
        cardNo: true,
        deviceUserName: true,
        receivedAt: true,
        deviceReportedAt: true,
      },
    });
  }
}
