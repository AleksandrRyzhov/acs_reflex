import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { REPORT_GROUP_BY_KINDS, REPORT_PERIOD_KINDS } from '@reflex/shared';
import type { Prisma, PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * CHECK-ограничения `report_presets` (шаг 147) — напрямую в БД, мимо Zod:
 * схема на сервере их не заменяет, рассылка этапа 5 читает таблицу как есть.
 */
describe('report_presets — ограничения БД (integration)', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let ownerUserId: string;
  let counter = 0;

  beforeAll(async () => {
    database = await createIsolatedPrisma('report-presets');
    prisma = database.prisma;
    ownerUserId = (
      await prisma.user.create({ data: { login: 'presets', passwordHash: 'x', displayName: 'Оператор', isActive: true } })
    ).id;
  });

  afterAll(async () => {
    await database?.close();
  });

  function preset(data: Partial<Prisma.ReportPresetUncheckedCreateInput> = {}) {
    counter += 1;
    return prisma.reportPreset.create({
      data: { ownerUserId, name: `Набор ${counter}`, reportType: 'passages', periodKind: 'today', ...data },
    });
  }

  const date = (value: string) => new Date(`${value}T00:00:00Z`);

  it('период — только из REPORT_PERIOD_KINDS', async () => {
    for (const periodKind of REPORT_PERIOD_KINDS.filter((kind) => kind !== 'custom')) await preset({ periodKind });
    await expectRejects(() => preset({ periodKind: 'nextYear' }));
  });

  it('custom — только с обеими датами', async () => {
    await preset({ periodKind: 'custom', dateFrom: date('2026-10-01'), dateTo: date('2026-10-13') });
    await expectRejects(() => preset({ periodKind: 'custom' }));
    await expectRejects(() => preset({ periodKind: 'custom', dateFrom: date('2026-10-01') }));
    await expectRejects(() => preset({ periodKind: 'custom', dateTo: date('2026-10-13') }));
  });

  it('у не custom дат нет', async () => {
    await expectRejects(() => preset({ periodKind: 'yesterday', dateFrom: date('2026-10-01'), dateTo: date('2026-10-13') }));
    await expectRejects(() => preset({ periodKind: 'yesterday', dateFrom: date('2026-10-01') }));
  });

  it('date_from ≤ date_to', async () => {
    await preset({ periodKind: 'custom', dateFrom: date('2026-10-13'), dateTo: date('2026-10-13') });
    await expectRejects(() => preset({ periodKind: 'custom', dateFrom: date('2026-10-14'), dateTo: date('2026-10-13') }));
  });

  it('group_by — пусто или из REPORT_GROUP_BY_KINDS', async () => {
    for (const groupBy of REPORT_GROUP_BY_KINDS) await preset({ groupBy });
    await expectRejects(() => preset({ groupBy: 'week' }));
  });

  it('threshold_minutes — 0..10080', async () => {
    await preset({ thresholdMinutes: 0 });
    await preset({ thresholdMinutes: 10080 });
    await expectRejects(() => preset({ thresholdMinutes: -1 }));
    await expectRejects(() => preset({ thresholdMinutes: 10081 }));
  });

  it('report_type — без CHECK: каталог пополняется без миграций', async () => {
    await preset({ reportType: 'timesheet' });
  });

  it('имя уникально у владельца', async () => {
    await preset({ name: 'Склад' });
    await expectRejects(() => preset({ name: 'Склад' }));
  });

  it('удаление оператора удаляет его наборы и их область', async () => {
    const user = await prisma.user.create({
      data: { login: 'presets-gone', passwordHash: 'x', displayName: 'Уволен', isActive: true },
    });
    const zone = await prisma.territory.create({ data: { name: 'Зона набора' } });
    const created = await preset({ ownerUserId: user.id });
    await prisma.reportPresetTerritory.create({ data: { presetId: created.id, territoryId: zone.id } });

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.reportPreset.count({ where: { id: created.id } })).toBe(0);
    expect(await prisma.reportPresetTerritory.count({ where: { presetId: created.id } })).toBe(0);
  });
});
