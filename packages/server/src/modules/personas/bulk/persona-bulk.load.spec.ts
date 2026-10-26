import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  normalizePersonaName,
  type BulkApplyResult,
  type BulkCondition,
  type BulkOperation,
  type BulkPreview,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';

/**
 * Шаг 76, критерий нагрузки README: массовая операция над 1000 сотрудников
 * быстрее 6 с. Цель — Pi, на машине разработки время заметно меньше;
 * оно выводится в лог и записывается в сообщение коммита.
 *
 * Сотрудники и карты заводятся напрямую через Prisma (`createMany` пачками):
 * тест измеряет применение, а не создание. Меряется только запрос
 * применения — предпросмотр перед ним не входит в замер.
 */
describe('PersonaBulkController — нагрузка на 1000 сотрудников (e2e)', () => {
  const TOTAL = 1000;
  const BATCH = 500;
  const LIMIT_MS = 6000;

  let e2e: E2eApp;
  let operator: E2eClient;
  let departmentId: string;
  let targetGroupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-bulk-load', { durable: true });
    const admin = e2e.superadmin();
    operator = await e2e.operator(['personas.bulk', 'personas.delete']);

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Нагрузочный отдел', parentId: null }))
      .body.id;
    const sourceGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Исходная', description: null, items: [] })
    ).body.id;
    targetGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Целевая', description: null, items: [] })
    ).body.id;

    for (let batchStart = 0; batchStart < TOTAL; batchStart += BATCH) {
      const ids: string[] = [];
      const rows = Array.from({ length: Math.min(BATCH, TOTAL - batchStart) }, (_, i) => {
        const index = batchStart + i;
        const name = { lastName: `Фамилия${index}`, firstName: `Имя${index}`, middleName: null };
        const id = randomUUID();
        ids.push(id);
        return { id, ...name, searchName: normalizePersonaName(name), departmentId, accessGroupId: sourceGroupId };
      });
      await e2e.prisma.persona.createMany({ data: rows });
      await e2e.prisma.personaCard.createMany({
        data: ids.map((personaId, i) => ({ personaId, slot: 1, number: String(5_000_000_000 + batchStart + i) })),
      });
    }
  }, 120_000);

  afterAll(async () => {
    await e2e?.close();
  });

  const conditions = (): BulkCondition[] => [
    { join: 'and', negate: false, field: 'department', ids: [departmentId], withDescendants: false },
  ];

  async function timedApply(path: string, operation: BulkOperation): Promise<number> {
    const preview = await operator.post<BulkPreview>('/personas/bulk/preview', { conditions: conditions(), operation });
    expect(preview.status).toBe(200);
    expect(preview.body.affectedCount).toBe(TOTAL);

    const body = {
      conditions: conditions(),
      ...(operation.kind === 'delete' ? {} : { operation }),
      today: preview.body.today,
      fingerprint: preview.body.fingerprint,
    };
    const start = performance.now();
    const res = await operator.post<BulkApplyResult>(path, body);
    const duration = performance.now() - start;

    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(TOTAL);
    return duration;
  }

  it(`смена группы у всех ${TOTAL} — меньше 6 с`, async () => {
    const duration = await timedApply('/personas/bulk/update', { kind: 'accessGroup', accessGroupId: targetGroupId });
    console.log(`POST /personas/bulk/update, ${TOTAL} сотрудников: ${duration.toFixed(0)} мс`);
    expect(duration).toBeLessThan(LIMIT_MS);
    expect(await e2e.prisma.personaChange.count({ where: { type: 'persona.bulkUpdated' } })).toBe(TOTAL);
  }, 30_000);

  it(`удаление всех ${TOTAL} пачкой — меньше 6 с`, async () => {
    const duration = await timedApply('/personas/bulk/delete', { kind: 'delete' });
    console.log(`POST /personas/bulk/delete, ${TOTAL} сотрудников: ${duration.toFixed(0)} мс`);
    expect(duration).toBeLessThan(LIMIT_MS);
    expect(await e2e.prisma.personaCard.count()).toBe(0);
    // Отзыв карты и удаление — по записи истории на каждого.
    const history = await e2e.prisma.personaChange.count({
      where: { type: { in: ['persona.cardRevoked', 'persona.bulkDeleted'] } },
    });
    expect(history).toBe(TOTAL * 2);
  }, 30_000);
});
