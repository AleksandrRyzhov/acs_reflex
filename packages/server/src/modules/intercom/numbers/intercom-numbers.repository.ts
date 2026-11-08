import { Injectable } from '@nestjs/common';
import type { IntercomNumberInput } from '@reflex/shared';
import type { PrismaLike } from '../../../database/transaction.types';
import { receivingTerminalCountsSql } from './number-scope.sql';

/** Номер со составом, как его хранит БД. `terminalCount` — сколько терминалов его получат. */
export interface StoredIntercomNumber {
  id: string;
  number: string;
  name: string;
  canOpenDoor: boolean;
  allTerminals: boolean;
  createdAt: Date;
  updatedAt: Date;
  recipients: Array<{ userId: string; displayName: string; isActive: boolean }>;
  devices: Array<{ deviceId: string; name: string }>;
  territories: Array<{ territoryId: number; name: string }>;
  terminalCount: number;
}

export interface IntercomNumberBrief {
  id: string;
  number: string;
  name: string;
}

const numberInclude = {
  recipients: {
    orderBy: { slot: 'asc' as const },
    include: { user: { select: { id: true, displayName: true, isActive: true } } },
  },
  devices: { include: { device: { select: { id: true, name: true } } } },
  territories: { include: { territory: { select: { id: true, name: true } } } },
};

type NumberRow = {
  id: string;
  number: string;
  name: string;
  canOpenDoor: boolean;
  allTerminals: boolean;
  createdAt: Date;
  updatedAt: Date;
  recipients: Array<{ user: { id: string; displayName: string; isActive: boolean } }>;
  devices: Array<{ device: { id: string; name: string } }>;
  territories: Array<{ territory: { id: number; name: string } }>;
};

/**
 * Таблицы справочника номеров. Границу транзакции задаёт сервис
 * (docs/PATTERNS.md, «Транзакции и аудит»).
 */
@Injectable()
export class IntercomNumbersRepository {
  async findAll(db: PrismaLike): Promise<StoredIntercomNumber[]> {
    const rows = await db.intercomNumber.findMany({ include: numberInclude });
    const counts = await this.terminalCounts(db);
    return rows.map((row) => toStored(row, counts.get(row.id) ?? 0));
  }

  findOptions(db: PrismaLike): Promise<Array<{ id: string; number: string; name: string }>> {
    return db.intercomNumber.findMany({ select: { id: true, number: true, name: true } });
  }

  async findById(db: PrismaLike, id: string): Promise<StoredIntercomNumber | null> {
    const row = await db.intercomNumber.findUnique({ where: { id }, include: numberInclude });
    if (!row) return null;
    const counts = await this.terminalCounts(db);
    return toStored(row, counts.get(row.id) ?? 0);
  }

  /** Номера, где учётная запись — адресат. */
  async findByRecipient(db: PrismaLike, userId: string): Promise<Array<{ id: string; number: string; name: string; canOpenDoor: boolean }>> {
    const rows = await db.intercomNumber.findMany({
      where: { recipients: { some: { userId } } },
      select: { id: true, number: true, name: true, canOpenDoor: true },
    });
    return rows;
  }

  async findBrief(db: PrismaLike, id: string): Promise<IntercomNumberBrief | null> {
    return db.intercomNumber.findUnique({ where: { id }, select: { id: true, number: true, name: true } });
  }

  async findByNumber(db: PrismaLike, number: string): Promise<IntercomNumberBrief | null> {
    return db.intercomNumber.findUnique({ where: { number }, select: { id: true, number: true, name: true } });
  }

  async create(db: PrismaLike, input: IntercomNumberInput): Promise<IntercomNumberBrief> {
    return db.intercomNumber.create({
      data: {
        number: input.number,
        name: input.name,
        canOpenDoor: input.canOpenDoor,
        allTerminals: input.allTerminals,
      },
      select: { id: true, number: true, name: true },
    });
  }

  async update(db: PrismaLike, id: string, input: IntercomNumberInput): Promise<void> {
    await db.intercomNumber.update({
      where: { id },
      data: {
        number: input.number,
        name: input.name,
        canOpenDoor: input.canOpenDoor,
        allTerminals: input.allTerminals,
      },
    });
  }

  /** Полная замена адресатов (slot с 1 по порядку списка), терминалов и зон. */
  async replaceComposition(db: PrismaLike, id: string, input: IntercomNumberInput): Promise<void> {
    await db.intercomNumberRecipient.deleteMany({ where: { numberId: id } });
    if (input.recipientIds.length > 0) {
      await db.intercomNumberRecipient.createMany({
        data: input.recipientIds.map((userId, index) => ({ numberId: id, slot: index + 1, userId })),
      });
    }
    await db.intercomNumberDevice.deleteMany({ where: { numberId: id } });
    if (input.deviceIds.length > 0) {
      await db.intercomNumberDevice.createMany({
        data: input.deviceIds.map((deviceId) => ({ numberId: id, deviceId })),
      });
    }
    await db.intercomNumberTerritory.deleteMany({ where: { numberId: id } });
    if (input.territoryIds.length > 0) {
      await db.intercomNumberTerritory.createMany({
        data: input.territoryIds.map((territoryId) => ({ numberId: id, territoryId })),
      });
    }
  }

  async delete(db: PrismaLike, id: string): Promise<void> {
    await db.intercomNumber.delete({ where: { id } });
  }

  /** Сколько привязок кнопки «Центр» смотрит на номер: общая (0 или 1) и терминалы. */
  async countCenterBindings(db: PrismaLike, numberId: string): Promise<number> {
    const settings = await db.intercomSettings.findUnique({ where: { id: 1 }, select: { centerNumberId: true } });
    const devices = await db.intercomDeviceSettings.count({ where: { centerNumberId: numberId } });
    return (settings?.centerNumberId === numberId ? 1 : 0) + devices;
  }

  async findUsers(db: PrismaLike, ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  async findDevices(db: PrismaLike, ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.device.findMany({ where: { id: { in: [...ids] } }, select: { id: true, catalogModel: true } });
    return new Map(rows.map((row) => [row.id, row.catalogModel]));
  }

  async findDevice(db: PrismaLike, id: string): Promise<{ id: string; name: string; catalogModel: string } | null> {
    return db.device.findUnique({ where: { id }, select: { id: true, name: true, catalogModel: true } });
  }

  /** Нескрытые зоны из переданных. Скрытая для нового номера — как отсутствующая. */
  async findActiveTerritories(db: PrismaLike, ids: readonly number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const rows = await db.territory.findMany({
      where: { id: { in: [...ids] }, deletedAt: null },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async userExists(db: PrismaLike, id: string): Promise<boolean> {
    const row = await db.user.findUnique({ where: { id }, select: { id: true } });
    return row !== null;
  }

  async findSettings(db: PrismaLike): Promise<{ centerNumberId: string | null; deviceOverrides: Array<{ deviceId: string; centerNumberId: string | null }> }> {
    const settings = await db.intercomSettings.findUnique({ where: { id: 1 }, select: { centerNumberId: true } });
    const overrides = await db.intercomDeviceSettings.findMany({
      orderBy: { deviceId: 'asc' },
      select: { deviceId: true, centerNumberId: true },
    });
    return { centerNumberId: settings?.centerNumberId ?? null, deviceOverrides: overrides };
  }

  async setCenter(db: PrismaLike, centerNumberId: string | null): Promise<void> {
    await db.intercomSettings.upsert({
      where: { id: 1 },
      create: { id: 1, centerNumberId },
      update: { centerNumberId },
    });
  }

  /**
   * Строка замены у терминала: `undefined` — строки нет (общая настройка),
   * `null` — явный «Центр не назначен».
   */
  async findDeviceCenter(db: PrismaLike, deviceId: string): Promise<string | null | undefined> {
    const row = await db.intercomDeviceSettings.findUnique({ where: { deviceId }, select: { centerNumberId: true } });
    if (!row) return undefined;
    return row.centerNumberId;
  }

  async setDeviceCenter(db: PrismaLike, deviceId: string, centerNumberId: string | null): Promise<void> {
    await db.intercomDeviceSettings.upsert({
      where: { deviceId },
      create: { deviceId, centerNumberId },
      update: { centerNumberId },
    });
  }

  async deleteDeviceCenter(db: PrismaLike, deviceId: string): Promise<void> {
    await db.intercomDeviceSettings.deleteMany({ where: { deviceId } });
  }

  private async terminalCounts(db: PrismaLike): Promise<Map<string, number>> {
    const rows = await db.$queryRaw<Array<{ id: string; count: number }>>`
      SELECT counts.id, counts.count FROM (${receivingTerminalCountsSql()}) counts`;
    return new Map(rows.map((row) => [row.id, row.count]));
  }
}

function toStored(row: NumberRow, terminalCount: number): StoredIntercomNumber {
  const devices = row.devices
    .map((link) => ({ deviceId: link.device.id, name: link.device.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const territories = row.territories
    .map((link) => ({ territoryId: link.territory.id, name: link.territory.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    canOpenDoor: row.canOpenDoor,
    allTerminals: row.allTerminals,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    recipients: row.recipients.map((link) => ({
      userId: link.user.id,
      displayName: link.user.displayName,
      isActive: link.user.isActive,
    })),
    devices,
    territories,
    terminalCount,
  };
}
