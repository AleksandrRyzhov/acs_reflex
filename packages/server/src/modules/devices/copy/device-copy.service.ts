import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type CopyDeviceDto,
  type DeviceItem,
  type PassageConfirmationMode,
  type PassageKind,
} from '@reflex/shared';
import type { Device, User } from '../../../../generated/prisma/client';
import { isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { DEVICE_ADDRESS_POLICY, type DeviceAddressPolicy } from '../connection/device-address-policy';
import { DeviceConnections } from '../connection/device-connections';
import { DEVICE_SECRET_CIPHER, type DeviceSecretCipher } from '../credentials/device-secret-cipher';
import { DevicesRepository } from '../devices.repository';
import { DevicesService } from '../devices.service';
import { DeviceSettingsRepository, type TerminalSettingsDto } from '../settings/device-settings.repository';
import { emptyRecognition } from '../settings/recognition-settings';
import { sameSettings } from '../settings/settings-support';

/**
 * A second terminal set up like the first: the operator gives the copy its
 * name, address and — if it differs — password; everything else, the login
 * included, is the source's (copyDeviceSchema).
 *
 * Only the database, one transaction: the copy is a new device, so nothing
 * reaches its terminal before adoption (step 116) — then the runtime holds
 * the terminal to the copied settings (DeviceTerminalSettings) and the sync
 * uploads the people of the copied access groups. No device call here
 * (CLAUDE.md, «Устройства», пп. 3, 4).
 *
 * The journal gets what creating the device by hand would have written:
 * created, connection, settings, and each access group it joined.
 */
@Injectable()
export class DeviceCopyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly settings: DeviceSettingsRepository,
    private readonly devices: DevicesService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(DEVICE_SECRET_CIPHER) private readonly cipher: DeviceSecretCipher,
    @Inject(DEVICE_ADDRESS_POLICY) private readonly addressPolicy: DeviceAddressPolicy,
    private readonly connections: DeviceConnections,
  ) {}

  async copy(sourceId: string, dto: CopyDeviceDto, actor: User): Promise<DeviceItem> {
    const source = await this.repository.findById(this.prisma, sourceId);
    if (!source) throw new AppException('common.notFound');

    this.addressPolicy.assertAllowed(dto.host);
    // The usual slip of a copy — the source's address left as is: two devices
    // on one terminal would both push their people to it.
    const holder = await this.repository.findOtherByHost(this.prisma, dto.host, sourceId);
    if (holder || source.host === dto.host) {
      const taken = holder ?? source;
      const params = { name: dto.name, host: dto.host, holderName: taken.name, holderId: taken.id };
      throw new AppException('device.networkAddressTaken', params, {
        fieldErrors: { host: formatErrorMessage('device.networkAddressTaken', params) },
      });
    }

    const id = randomUUID();
    // Encryption is CPU work — outside the transaction; the AAD is the new id.
    const password = this.cipher.encrypt(id, dto.password === '' ? this.sourcePassword(source) : dto.password);

    const [stored, items] = await Promise.all([
      this.settings.findSettings(this.prisma, sourceId),
      dto.accessGroups ? this.repository.findAccessGroupItems(this.prisma, sourceId) : Promise.resolve([]),
    ]);
    // CHECKs keep the text columns to the shared lists.
    const terminalSettings = stored as TerminalSettingsDto;
    const hasSettings = !sameSettings(NO_SETTINGS, stored);

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const device = await this.repository.create(tx, {
          id,
          name: dto.name,
          // CHECKs keep these columns to the shared lists.
          passageConfirmation: source.passageConfirmation as PassageConfirmationMode,
          passageKind: source.passageKind as PassageKind,
          passagePhotos: source.passagePhotos,
        });
        await this.repository.updateConnection(tx, id, {
          host: dto.host,
          port: source.port,
          scheme: source.scheme === 'http' ? 'http' : 'https',
          // Terminals of one site share the login; a source without one has never been configured.
          login: source.login ?? DEFAULT_LOGIN,
          password,
        });
        if (hasSettings) await this.settings.saveSettings(tx, id, terminalSettings);
        await this.repository.addToAccessGroups(
          tx,
          id,
          items.map((item) => ({ accessGroupId: item.accessGroup.id, scheduleId: item.scheduleId })),
        );

        const target = { device: { id, name: device.name } };
        const params = { name: device.name };
        await this.audit.write(tx, { type: 'device.created', actor, target, params });
        await this.audit.write(tx, { type: 'device.connectionChanged', actor, target, params });
        if (hasSettings || source.passagePhotos !== null || source.passageConfirmation !== 'presentation') {
          await this.audit.write(tx, { type: 'device.settingsChanged', actor, target, params });
        }
        for (const { accessGroup } of items) {
          await this.audit.write(tx, {
            type: 'accessGroup.updated',
            actor,
            target: { accessGroup },
            params: { name: accessGroup.name },
          });
        }
        return { result: undefined };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'device.nameTaken',
          { name: dto.name },
          { fieldErrors: { name: formatErrorMessage('device.nameTaken', { name: dto.name }) }, cause: error },
        );
      }
      throw error;
    }

    // The runtime takes the new device up at once (connects, reads capabilities).
    this.connections.poke(id);
    return this.devices.get(id);
  }

  /** The source's password, for a copy that keeps it. Never leaves the server. */
  private sourcePassword(source: Device): string {
    if (source.passwordCipher === null) {
      throw new AppException('device.passwordRequired', undefined, {
        fieldErrors: { password: formatErrorMessage('device.passwordRequired') },
      });
    }
    try {
      return this.cipher.decrypt(source.id, {
        nonce: source.passwordNonce!,
        ciphertext: source.passwordCipher,
        tag: source.passwordTag!,
        keyId: source.passwordKeyId!,
      });
    } catch (error) {
      throw new AppException('device.credentialsKeyMismatch', { name: source.name, deviceId: source.id }, { cause: error });
    }
  }
}

/** The terminals' factory login — as the connection form suggests it. */
const DEFAULT_LOGIN = 'admin';

/** A device whose settings were never saved nor read: nothing to copy. */
const NO_SETTINGS: TerminalSettingsDto = {
  showName: null,
  verifyMode: null,
  language: null,
  faceDistance: null,
  door: { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null, lock: null },
  ...emptyRecognition(),
};
