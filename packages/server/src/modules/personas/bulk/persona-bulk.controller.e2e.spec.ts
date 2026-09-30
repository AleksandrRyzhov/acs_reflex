import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  BULK_PREVIEW_SAMPLE_SIZE,
  localDateString,
  normalizeSearchText,
  type BulkPreview,
  type ErrorResponse,
  type PersonaDetail,
} from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';

/** Шаг 75: POST /personas/bulk/preview — права, валидация и «ничего не записывает». */
describe('PersonaBulkController — предпросмотр (e2e)', () => {
  let e2e: E2eApp;
  let departmentId: string;
  let sourceGroupId: string;
  let targetGroupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-bulk');
    const admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Цех', parentId: null })).body.id;
    sourceGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Общая', description: null, items: [] })
    ).body.id;
    targetGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Ночная смена', description: null, items: [] })
    ).body.id;

    // Больше, чем влезает в sample, и фамилии в разнобой — проверить сортировку.
    const lastNames = ['Яковлев', 'Абрамов', 'Петров', 'Борисов', 'Сидоров', 'Васильев', 'Григорьев', 'Дмитриев',
      'Егоров', 'Жуков', 'Зайцев', 'Ильин', 'Козлов', 'Лебедев', 'Морозов', 'Новиков', 'Орлов', 'Павлов',
      'Романов', 'Соколов', 'Тарасов', 'Уваров', 'Фёдоров', 'Хохлов', 'Цветков'];
    for (const lastName of lastNames) {
      const res = await admin.post<PersonaDetail>('/personas', {
        lastName,
        firstName: 'Иван',
        middleName: null,
        personnelNumber: null,
        departmentId,
        accessGroupId: sourceGroupId,
        positionId: null,
        phone: null,
        note: null,
        validFrom: null,
        validUntil: null,
      });
      expect(res.status).toBe(201);
    }
    // 25 people one by one through the API — each a transaction with audit and
    // history. Alone ~2 s, but under `bun run test` (4 threads) it went past the
    // default 5 s of a hook.
  }, 30_000);

  afterAll(async () => {
    await e2e?.close();
  });

  function request() {
    return {
      conditions: [{ join: 'and', negate: false, field: 'accessGroup', ids: [sourceGroupId] }],
      operation: { kind: 'accessGroup', accessGroupId: targetGroupId },
    };
  }

  it('без personas.bulk — 403', async () => {
    const updater = await e2e.operator(['personas.update']);
    const res = await updater.post<ErrorResponse>('/personas/bulk/preview', request());
    expect(res.status).toBe(403);
  });

  it('с одним personas.bulk — 200', async () => {
    const operator = await e2e.operator(['personas.bulk']);
    const res = await operator.post<BulkPreview>('/personas/bulk/preview', request());
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(25);
  });

  it('удаление в предпросмотре — тоже под одним personas.bulk', async () => {
    const operator = await e2e.operator(['personas.bulk']);
    const res = await operator.post<BulkPreview>('/personas/bulk/preview', { ...request(), operation: { kind: 'delete' } });
    expect(res.status).toBe(200);
    expect(res.body.revoked).toEqual({ cards: 0, plates: 0, pins: 0 });
  });

  it('невалидное тело — 400 с fieldErrors', async () => {
    const operator = await e2e.operator(['personas.bulk']);
    const res = await operator.post<ErrorResponse>('/personas/bulk/preview', {
      conditions: [],
      operation: { kind: 'accessGroup', accessGroupId: 'not-a-uuid' },
    });
    expect(res.status).toBe(400);
    // Ключи плоские, с точкой — toHaveProperty понял бы точку как вложенность.
    expect(Object.keys(res.body.fieldErrors ?? {})).toContain('conditions');
    expect(Object.keys(res.body.fieldErrors ?? {})).toContain('operation.accessGroupId');
  });

  it('предпросмотр ничего не записывает', async () => {
    const counts = () =>
      Promise.all([e2e.prisma.event.count(), e2e.prisma.eventOutbox.count(), e2e.prisma.personaChange.count()]);
    const updatedAt = async () =>
      (await e2e.prisma.persona.findMany({ select: { id: true, updatedAt: true }, orderBy: { id: 'asc' } })).map(
        (row) => `${row.id}:${row.updatedAt.toISOString()}`,
      );

    // Оператор — до замера: его создание к предпросмотру не относится.
    const operator = await e2e.operator(['personas.bulk']);
    const countsBefore = await counts();
    const updatedBefore = await updatedAt();

    for (const body of [request(), { ...request(), operation: { kind: 'delete' } }]) {
      const res = await operator.post('/personas/bulk/preview', body);
      expect(res.status).toBe(200);
    }

    expect(await counts()).toEqual(countsBefore);
    expect(await updatedAt()).toEqual(updatedBefore);
  });

  it(`sample не длиннее ${BULK_PREVIEW_SAMPLE_SIZE} и отсортирован по ФИО; today — сегодня`, async () => {
    const operator = await e2e.operator(['personas.bulk']);
    const res = await operator.post<BulkPreview>('/personas/bulk/preview', request());

    expect(res.status).toBe(200);
    expect(res.body.sample).toHaveLength(BULK_PREVIEW_SAMPLE_SIZE);
    const keys = res.body.sample.map((item) => normalizeSearchText(item.fio));
    expect(keys).toEqual([...keys].sort());
    expect(res.body.sample[0]!.fio).toBe('Абрамов Иван');
    expect(res.body.sample[0]!.department).toBe('Цех');
    expect(res.body.today).toBe(localDateString(new Date()));
  });
});
