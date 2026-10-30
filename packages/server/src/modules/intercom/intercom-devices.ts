import { Injectable } from '@nestjs/common';
import { AppException, UI_MESSAGES } from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DevicesRepository, type RuntimeDevice } from '../devices/devices.repository';

/**
 * Устройство для домофонии — видео (шаг 175) и разговор (шаг 176): есть,
 * включено, принято и на связи. Отказ — до любого обращения к терминалу.
 */
@Injectable()
export class IntercomDevices {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly connections: DeviceConnections,
  ) {}

  /** Нет устройства — `common.notFound`; недоступно — `intercom.deviceUnavailable` с состоянием словами. */
  async available(deviceId: string): Promise<RuntimeDevice> {
    const device = await this.find(deviceId);
    if (device.enabled && device.adoptionState === 'adopted' && this.connections.onlineSince(device.id) !== null) return device;
    // Состояние словами — то же, что в колонке «Связь» списка устройств.
    let state: string;
    if (!device.enabled) state = UI_MESSAGES.devices.states.disabled;
    else if (device.adoptionState === 'new') state = UI_MESSAGES.intercom.stateNotAdopted;
    else state = UI_MESSAGES.devices.states[(await this.connections.status(device.id)).state];
    throw new AppException('intercom.deviceUnavailable', { name: device.name, deviceId: device.id, state });
  }

  async find(deviceId: string): Promise<RuntimeDevice> {
    const device = await this.repository.findRuntimeDevice(this.prisma, deviceId);
    if (!device) throw new AppException('common.notFound');
    return device;
  }

  online(deviceId: string): boolean {
    return this.connections.onlineSince(deviceId) !== null;
  }
}
