import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { DevicesRepository } from '../devices.repository';
import { DEVICE_SECRET_CIPHER, type DeviceSecretCipher } from './device-secret-cipher';

/**
 * Compares PIN_MASTER_KEY with the key the stored device passwords are
 * encrypted with — the same check as PinKeyCheckService (ADR-0009), for the
 * same scenario: the database restored from a backup without `.env`.
 *
 * The server starts anyway: one unreadable password must not stop the whole
 * checkpoint. Unlike pins, the fix is local — re-entering the password of a
 * device writes it with the current key, so the runtime (step 94) decides per
 * device by `password_key_id` and reports `device.credentialsKeyMismatch`;
 * this flag is the summary for health (step 125).
 */
@Injectable()
export class DeviceSecretKeyCheckService implements OnModuleInit {
  private readonly logger = new Logger(DeviceSecretKeyCheckService.name);
  private foreignCount = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    @Inject(DEVICE_SECRET_CIPHER) private readonly cipher: DeviceSecretCipher,
  ) {}

  get mismatch(): boolean {
    return this.foreignCount > 0;
  }

  async onModuleInit(): Promise<void> {
    await this.check();
  }

  /** Public: a test calls it after preparing data, like PinKeyCheckService.check(). */
  async check(): Promise<void> {
    this.foreignCount = await this.devices.countWithOtherPasswordKey(this.prisma, this.cipher.keyId);
    if (this.foreignCount > 0) {
      // Operator-facing log line: Russian, like PinKeyCheckService. No passwords, only the count.
      this.logger.error(
        `PIN_MASTER_KEY не совпадает с ключом, которым зашифрованы пароли устройств (${this.foreignCount}): эти устройства не подключатся, пока пароль не введут заново или не вернут ключ из резервной копии (ADR-0009)`,
      );
    }
  }
}
