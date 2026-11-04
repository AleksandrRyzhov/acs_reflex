import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';
import { numbersAllowedOn } from '../../intercom/numbers/number-scope.sql';
import type { PhonebookRecord } from '../../intercom/phonebook/phonebook-diff';

/**
 * Желаемый справочник терминала и хеш уже залитого (шаг 214).
 * Номера мониторов (шаг 182) присоединяются к этому списку, когда появится их таблица.
 * Сейчас таблицы нет — не выдумываем.
 */
@Injectable()
export class IntercomPhonebookRepository {
  async desired(db: PrismaLike, deviceId: string): Promise<PhonebookRecord[]> {
    const rows = await db.$queryRaw<Array<{ room: string }>>(Prisma.sql`
      SELECT n.number AS room
      FROM intercom_numbers n
      WHERE n.id IN (${numbersAllowedOn(deviceId)})
      ORDER BY n.number
    `);
    // На терминал уходит один SIP-номер, равный номеру комнаты. Адресатов сюда нет:
    // станция звонит им сама, и смена адресата хеш не меняет.
    return rows.map((row) => ({ roomNo: row.room, phoneNumbers: [row.room] }));
  }

  async hashOf(db: PrismaLike, deviceId: string): Promise<string | null> {
    const row = await db.intercomDevicePhonebook.findUnique({ where: { deviceId }, select: { hash: true } });
    return row?.hash.trim() ?? null;
  }

  /** `false` — хеш тот же, строку не переписывали. */
  async save(db: PrismaLike, deviceId: string, hash: string, appliedAt: Date): Promise<boolean> {
    const existing = await db.intercomDevicePhonebook.findUnique({ where: { deviceId }, select: { hash: true } });
    if (existing?.hash.trim() === hash) return false;
    await db.intercomDevicePhonebook.upsert({
      where: { deviceId },
      create: { deviceId, hash, appliedAt },
      update: { hash, appliedAt },
    });
    return true;
  }
}
