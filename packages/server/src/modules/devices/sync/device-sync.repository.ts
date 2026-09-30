import { Injectable } from '@nestjs/common';
import type { PrismaLike } from '../../../database/transaction.types';
import type { TemplateAllocationPlan, TemplateRow, TemplateState } from './template-allocation';

/**
 * `device_templates` and `device_personas` — what is on each terminal (step 106;
 * stage2 plan, «Состояние синхронизации»). The reconciliation queries join
 * them later (step 108).
 *
 * Methods take `PrismaLike` first: the transaction belongs to the caller
 * (_PATTERNS.md, «Транзакции и аудит»).
 */
@Injectable()
export class DeviceSyncRepository {
  /**
   * Serializes template allocation of one device: two allocations reading the
   * same free number would collide on the primary key. `NO KEY UPDATE`, not
   * `UPDATE`: it does not wait for inserts into `device_personas` (their FK
   * takes `KEY SHARE` on the device row). `false` — no such device.
   */
  async lockDeviceTemplates(db: PrismaLike, deviceId: string): Promise<boolean> {
    const rows = await db.$queryRaw<unknown[]>`SELECT 1 FROM devices WHERE id = ${deviceId}::uuid FOR NO KEY UPDATE`;
    return rows.length === 1;
  }

  async findTemplates(db: PrismaLike, deviceId: string): Promise<TemplateRow[]> {
    const rows = await db.deviceTemplate.findMany({
      where: { deviceId },
      orderBy: { templateNo: 'asc' },
      select: {
        templateNo: true,
        accessGroupId: true,
        state: true,
        appliedHash: true,
        _count: { select: { appliedPersonas: true } },
      },
    });
    return rows.map((row) => ({
      templateNo: row.templateNo,
      accessGroupId: row.accessGroupId,
      state: row.state as TemplateState,
      applied: row.appliedHash !== null,
      referenced: row._count.appliedPersonas > 0,
    }));
  }

  /**
   * Updates first — a row that lets its group go must do so before the group's
   * new row appears (unique `(device_id, access_group_id)`) — then deletes, then
   * inserts into the numbers the deletes freed.
   */
  async applyTemplatePlan(db: PrismaLike, deviceId: string, plan: TemplateAllocationPlan): Promise<void> {
    for (const row of plan.update) {
      await db.deviceTemplate.update({
        where: { deviceId_templateNo: { deviceId, templateNo: row.templateNo } },
        data: { state: row.state, accessGroupId: row.accessGroupId, ...(row.resetApplied && { appliedHash: null }) },
      });
    }
    if (plan.release.length > 0) {
      await db.deviceTemplate.deleteMany({ where: { deviceId, templateNo: { in: [...plan.release] } } });
    }
    if (plan.create.length > 0) {
      await db.deviceTemplate.createMany({ data: plan.create.map((row) => ({ deviceId, ...row })) });
    }
  }

  /**
   * The end of retirement (step 112, phase 7): the template is switched off on
   * the terminal — the number is free unless somebody applied still points at
   * it. `false` — the row is not retiring (the group came back) or referenced.
   * The foreign key from `device_personas` guards the same fact against a
   * concurrent write.
   */
  async releaseRetiredTemplate(db: PrismaLike, deviceId: string, templateNo: number): Promise<boolean> {
    const { count } = await db.deviceTemplate.deleteMany({
      where: { deviceId, templateNo, state: 'retiring', appliedPersonas: { none: {} } },
    });
    return count === 1;
  }
}
