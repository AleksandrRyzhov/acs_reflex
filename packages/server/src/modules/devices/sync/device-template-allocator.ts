import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import type { PrismaLike } from '../../../database/transaction.types';
import { PersonasRepository } from '../../personas/personas.repository';
import { DevicesRepository } from '../devices.repository';
import { DeviceSyncRepository } from './device-sync.repository';
import { planTemplateAllocation } from './template-allocation';

export interface TemplateAllocationResult {
  /** Access group → template number on this device. */
  readonly assigned: ReadonlyMap<string, number>;
  /**
   * Device-level error (stage2 plan, «Классы ошибок», c): numbers ran out, or
   * the device reports no template range. Not thrown — a sync round records it
   * in the device status and goes on with the groups that have numbers.
   */
  readonly error: AppException | null;
}

/**
 * Hands out template numbers on one device — the preparation of a sync round
 * (stage2 plan, «Раунды»). Database only: switching templates off on the
 * terminal is the executor's work (step 112).
 */
@Injectable()
export class DeviceTemplateAllocator {
  constructor(
    private readonly devices: DevicesRepository,
    private readonly personas: PersonasRepository,
    private readonly sync: DeviceSyncRepository,
  ) {}

  /**
   * Must run inside a transaction: it locks the device, reads the rows and
   * writes the plan. The caller owns it — the round prepares templates and
   * reconciles people together (step 111).
   */
  async allocate(db: PrismaLike, deviceId: string): Promise<TemplateAllocationResult> {
    const device = await this.devices.findRuntimeDevice(db, deviceId);
    if (device === null || !(await this.sync.lockDeviceTemplates(db, deviceId))) {
      return { assigned: new Map(), error: null };
    }

    const first = device.capabilities?.templateNoFirst ?? null;
    const last = device.capabilities?.templateNoLast ?? null;
    // Without the range nothing is known about which numbers are safe — the rows
    // stay as they are. The connection marks such a device `unsupported` (step 94)
    // and no round reaches here; this is the guard for a row read before that.
    if (first === null || last === null) {
      return {
        assigned: new Map(),
        error: new AppException('device.unsupported', {
          name: device.name,
          deviceId,
          features: 'UserRightPlanTemplate',
        }),
      };
    }

    // Only groups somebody is in: an empty group needs no template, and the
    // terminal has fewer numbers than the system has groups (126 against 128).
    // Name order — the error lists the groups the way the operator reads them,
    // and which group is left without a number does not jump between rounds.
    const groups = await this.devices.findAccessGroupsUsing(db, deviceId);
    const inUse = await this.personas.findAccessGroupIdsInUse(
      db,
      groups.map((group) => group.id),
    );
    const wanted = groups
      .filter((group) => inUse.has(group.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

    const plan = planTemplateAllocation(
      await this.sync.findTemplates(db, deviceId),
      wanted.map((group) => group.id),
      { first, last },
    );
    await this.sync.applyTemplatePlan(db, deviceId, plan);

    if (plan.exhausted.length === 0) return { assigned: plan.assigned, error: null };
    const exhausted = wanted.filter((group) => plan.exhausted.includes(group.id));
    return {
      assigned: plan.assigned,
      error: new AppException('device.templateNumbersExhausted', {
        name: device.name,
        deviceId,
        accessGroups: exhausted.map((group) => group.name).join(', '),
        accessGroupId: exhausted[0]!.id,
      }),
    };
  }
}
