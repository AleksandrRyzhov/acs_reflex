import { Injectable } from '@nestjs/common';
import type { StorageSettingsValues } from '@reflex/shared';
import type { PrismaLike } from '../../database/transaction.types';

/** Единственная строка `storage_settings` (CHECK id = 1). */
const ROW_ID = 1;

export type StorageSettingsRow = StorageSettingsValues & {
  updatedAt: Date;
  updatedBy: { id: string; displayName: string } | null;
};

const SELECT = {
  passagePhotosRetentionDays: true,
  intercomSnapshotsRetentionDays: true,
  reportOriginalsRetentionDays: true,
  eventsArchiveAfterMonths: true,
  updatedAt: true,
  updatedBy: { select: { id: true, displayName: true } },
} as const;

/**
 * Доступ к `storage_settings` (шаг 232, ADR-0047, п. 1–2). Методы принимают
 * `PrismaLike`: транзакцию открывает сервис (PATTERNS, «Транзакции и аудит»).
 */
@Injectable()
export class StorageSettingsRepository {
  /** Строка или `null` — сервер ещё ни разу не запускался на этой базе. */
  async read(db: PrismaLike): Promise<StorageSettingsRow | null> {
    return db.storageSettings.findUnique({ where: { id: ROW_ID }, select: SELECT });
  }

  /**
   * Строку в транзакции изменения — под блокировкой: два одновременных `PUT`
   * не посчитают изменения от одного и того же «было».
   */
  async lock(db: PrismaLike): Promise<void> {
    await db.$queryRaw`SELECT id FROM storage_settings WHERE id = ${ROW_ID} FOR UPDATE`;
  }

  /**
   * Первый запуск: `INSERT … ON CONFLICT DO NOTHING`. Вторая копия сервера могла
   * вставить строку первой — тогда ничего не меняется, сервис читает её строку.
   */
  async upsertInitial(db: PrismaLike, values: StorageSettingsValues): Promise<void> {
    await db.storageSettings.createMany({ data: [{ id: ROW_ID, ...values }], skipDuplicates: true });
  }

  async update(db: PrismaLike, values: StorageSettingsValues, userId: string): Promise<StorageSettingsRow> {
    return db.storageSettings.update({
      where: { id: ROW_ID },
      data: { ...values, updatedAt: new Date(), updatedByUserId: userId },
      select: SELECT,
    });
  }
}
