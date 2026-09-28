import { existsSync, readFileSync } from 'node:fs';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AppException, formatClockMoment, type ServerClockTrustSource } from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { DevicesRepository } from '../devices.repository';

/** What the host says about its clock. A DI token: tests do not depend on the machine they run on. */
export const CLOCK_TRUST_PROBE = Symbol('CLOCK_TRUST_PROBE');

export type ClockTrustProbe = {
  /** systemd-timesyncd has synchronised the clock since boot. */
  isSynchronized(): boolean;
  /** Id of the current OS boot; `null` — not Linux (development on Windows). */
  bootId(): string | null;
};

export const SYSTEM_CLOCK_TRUST_PROBE: ClockTrustProbe = {
  // timesyncd creates the file on the first successful sync and removes it
  // at shutdown (/run is tmpfs): its presence means "synced during this boot".
  isSynchronized: () => existsSync('/run/systemd/timesync/synchronized'),
  bootId: () => {
    try {
      return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null;
    } catch {
      return null;
    }
  },
};

export type ClockTrustState = {
  trusted: boolean;
  source: ServerClockTrustSource | null;
  /** The operator's «время верное» would change something. */
  canConfirm: boolean;
};

/**
 * Whether the server's clock is good enough to set 40 terminals by it
 * (step 97; stage2 plan, «Время»; ADR-0014). A Pi has no RTC battery: after
 * a power cut it may boot with a clock days off, and setting the terminals
 * from it would break schedules and passage times everywhere at once.
 *
 * Trusted when (DEVICE_CLOCK_TRUST=auto): systemd reports a network sync, or
 * an operator confirmed the time during this OS boot, or development mode.
 * `trusted` / `never` force the answer.
 *
 * The confirmation is keyed by boot_id and kept in the database: a server
 * restart (update, crash) within the same boot keeps it, a reboot drops it.
 * Without a boot id (not Linux) it lasts until the process ends.
 */
@Injectable()
export class ClockTrust implements OnModuleInit {
  private readonly currentBootId: string | null;
  private confirmedBootId: string | null = null;
  private confirmedInProcess = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(CLOCK_TRUST_PROBE) private readonly probe: ClockTrustProbe,
  ) {
    // A boot id never changes while the process lives.
    this.currentBootId = probe.bootId();
  }

  async onModuleInit(): Promise<void> {
    // Loaded once: afterwards only this process writes the row. `state()`
    // stays synchronous — the supervisor asks it on every tick.
    this.confirmedBootId = await this.repository.findClockConfirmationBootId(this.prisma);
  }

  state(): ClockTrustState {
    const mode = this.config.deviceClockTrust;
    if (mode === 'trusted') return { trusted: true, source: 'forced', canConfirm: false };
    if (mode === 'never') return { trusted: false, source: 'forced', canConfirm: false };

    if (this.probe.isSynchronized()) return { trusted: true, source: 'systemd', canConfirm: false };
    if (this.isConfirmed()) return { trusted: true, source: 'operator', canConfirm: false };
    if (this.config.nodeEnv === 'development') return { trusted: true, source: 'development', canConfirm: false };
    return { trusted: false, source: null, canConfirm: true };
  }

  /**
   * «Время верное». Journaled with the server time the operator saw confirmed —
   * if it later turns out wrong, the journal shows who vouched for what.
   * Already trusted — nothing to do (the banner was stale).
   */
  async confirm(actor: User, now: number, utcOffsetMinutes: number): Promise<void> {
    if (this.config.deviceClockTrust !== 'auto') throw new AppException('device.clockTrustForced');
    if (this.state().trusted) return;

    const bootId = this.currentBootId;
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (bootId !== null) await this.repository.saveClockConfirmation(tx, bootId, new Date(now));
      await this.audit.write(tx, {
        type: 'system.clockConfirmed',
        actor,
        params: { serverTime: formatClockMoment(now, utcOffsetMinutes) },
      });
      return { result: undefined };
    });
    // After the commit: a rolled-back confirmation must not trust the clock.
    if (bootId !== null) this.confirmedBootId = bootId;
    else this.confirmedInProcess = true;
  }

  private isConfirmed(): boolean {
    if (this.currentBootId === null) return this.confirmedInProcess;
    return this.confirmedBootId === this.currentBootId;
  }
}
