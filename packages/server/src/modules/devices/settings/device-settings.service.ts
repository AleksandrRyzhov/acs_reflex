import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  type DeviceLanguage,
  type DeviceSettingsView,
  type DeviceVerifyMode,
  type DoorContactType,
  type SaveDeviceSettingsDto,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { DevicesRepository } from '../devices.repository';
import { DeviceSettingsRepository, type StoredDeviceSettings } from './device-settings.repository';
import { DeviceTerminalSettings } from './device-terminal-settings';
import { sameSettings, settingsSupportOf, settingsViolation } from './settings-support';

/**
 * Door and terminal parameters (step 121): the operator's choice in the
 * database. The terminal follows on the next supervisor tick
 * (DeviceTerminalSettings) — no device call from here (CLAUDE.md,
 * «Устройства», п. 3), so saving works with the terminal offline too.
 */
@Injectable()
export class DeviceSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    private readonly repository: DeviceSettingsRepository,
    private readonly terminal: DeviceTerminalSettings,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async get(id: string): Promise<DeviceSettingsView> {
    const device = await this.devices.findById(this.prisma, id);
    if (!device) throw new AppException('common.notFound');
    const [stored, capabilities] = await Promise.all([
      this.repository.findSettings(this.prisma, id),
      this.repository.findCapabilities(this.prisma, id),
    ]);
    return { settings: toDto(stored), support: settingsSupportOf(capabilities), terminal: this.terminal.statusOf(id) };
  }

  async save(id: string, dto: SaveDeviceSettingsDto, actor: User): Promise<DeviceSettingsView> {
    const device = await this.devices.findById(this.prisma, id);
    if (!device) throw new AppException('common.notFound');
    const [stored, capabilities] = await Promise.all([
      this.repository.findSettings(this.prisma, id),
      this.repository.findCapabilities(this.prisma, id),
    ]);

    // A repeated save changes nothing: no SD write, no journal entry.
    if (sameSettings(dto, stored)) return this.get(id);

    const violation = settingsViolation(dto, stored, settingsSupportOf(capabilities), device);
    if (violation) throw new AppException(violation.code, violation.params, { fieldErrors: violation.fieldErrors });

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.saveSettings(tx, id, dto);
      await this.audit.write(tx, {
        type: 'device.settingsChanged',
        actor,
        target: { device: { id: device.id, name: device.name } },
        params: { name: device.name },
      });
      return { result: undefined };
    });

    return this.get(id);
  }
}

/** CHECKs keep the text columns to the shared lists. */
function toDto(stored: StoredDeviceSettings): SaveDeviceSettingsDto {
  return {
    showName: stored.showName,
    verifyMode: stored.verifyMode as DeviceVerifyMode | null,
    language: stored.language as DeviceLanguage | null,
    door: {
      openDuration: stored.door.openDuration,
      alarmTimeout: stored.door.alarmTimeout,
      doorSensor: stored.door.doorSensor as DoorContactType | null,
      exitButton: stored.door.exitButton as DoorContactType | null,
    },
  };
}
