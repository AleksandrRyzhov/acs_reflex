import { Inject, Injectable } from '@nestjs/common';
import type { SystemInfo } from '@reflex/shared';
import { APP_VERSION } from '../../common/version';
import { LicenseService } from '../license/license.service';
import { REPORT_SIGNER, type ReportSigner } from '../reports/documents/report-signer';
import { BackupStatusService } from './backup-status.service';

/**
 * Раздел «Система» (аудит 2026-10): версия, лицензия, часы и пояс сервера.
 * Состояние (база, диск, проблемы) — HealthService: тот отвечает без сессии
 * и опрашивается мониторингом, а здесь — подробности для администратора.
 */
@Injectable()
export class SystemService {
  constructor(
    private readonly license: LicenseService,
    private readonly backup: BackupStatusService,
    @Inject(REPORT_SIGNER) private readonly reportSigner: ReportSigner,
  ) {}

  async info(now: Date = new Date()): Promise<SystemInfo> {
    const state = this.license.getState();
    const details = state.licensed ? await this.license.details() : null;
    return {
      version: APP_VERSION,
      serverTime: now.toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      utcOffsetMinutes: -now.getTimezoneOffset(),
      license: details && {
        licenseId: details.licenseId,
        activatedAt: details.activatedAt.toISOString(),
        degraded: state.degraded,
        restricted: state.restricted,
        graceDaysLeft: state.graceDaysLeft ?? null,
      },
      backup: await this.backup.read(),
      // Ключ проверки подписи документов (ADR-0030, п. 5): им документ проверяется и без сервера.
      reportSigningKey: this.reportSigner.publicKey,
    };
  }
}
