import { Injectable } from '@nestjs/common';
import type { Device } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Устройство со счётчиком групп доступа, в которых оно используется. */
export interface DeviceWithAccessGroupCount extends Device {
  accessGroupCount: number;
}

/**
 * Доступ к таблице devices.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `_PATTERNS.md`.
 */
@Injectable()
export class DevicesRepository {
  async findAll(db: PrismaLike): Promise<DeviceWithAccessGroupCount[]> {
    const devices = await db.device.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { accessGroupItems: true } } },
    });
    return devices.map(toDeviceWithCount);
  }

  async findById(db: PrismaLike, id: string): Promise<DeviceWithAccessGroupCount | null> {
    const device = await db.device.findUnique({
      where: { id },
      include: { _count: { select: { accessGroupItems: true } } },
    });
    return device ? toDeviceWithCount(device) : null;
  }

  async create(db: PrismaLike, name: string): Promise<Device> {
    return db.device.create({ data: { name } });
  }

  async update(db: PrismaLike, id: string, name: string): Promise<Device> {
    return db.device.update({ where: { id }, data: { name } });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.device.delete({ where: { id } });
  }

  /** Устройства с паролем, зашифрованным не текущим ключом, — проверка ключа при старте. */
  async countWithOtherPasswordKey(db: PrismaLike, keyId: string): Promise<number> {
    return db.device.count({ where: { passwordKeyId: { not: keyId } } });
  }

  /** Группы доступа, в которые входит устройство — для сообщения об отказе в удалении. */
  async findAccessGroupsUsing(db: PrismaLike, deviceId: string): Promise<Array<{ id: string; name: string }>> {
    const items = await db.accessGroupItem.findMany({
      where: { deviceId },
      select: { accessGroup: { select: { id: true, name: true } } },
    });
    return items.map((item) => item.accessGroup);
  }
}

function toDeviceWithCount(device: Device & { _count: { accessGroupItems: number } }): DeviceWithAccessGroupCount {
  const { _count, ...rest } = device;
  return { ...rest, accessGroupCount: _count.accessGroupItems };
}
