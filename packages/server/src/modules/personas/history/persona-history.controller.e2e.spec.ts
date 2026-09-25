import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaDetail, PersonaHistoryPage } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';

describe('PersonaHistoryController (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-history');
    admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
    accessGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
    ).body.id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function createPersona(lastName: string): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', {
      lastName,
      firstName: 'Иван',
      middleName: null,
      departmentId,
      accessGroupId,
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  /** Историю на этом шаге пишут только тесты — операции подключаются на шагах 72–73. */
  async function addEntry(personaId: string): Promise<void> {
    await e2e.prisma.personaChange.create({
      data: { personaId, type: 'persona.cardAssigned', identifierValue: '0012345678' },
    });
  }

  it('только с personas.view — 403, с personas.history — 200', async () => {
    const id = await createPersona('Правов');
    const viewer = await e2e.operator(['personas.view']);
    const historian = await e2e.operator(['personas.history']);

    expect((await viewer.get(`/personas/${id}/history`)).status).toBe(403);
    expect((await historian.get(`/personas/${id}/history`)).status).toBe(200);
  });

  it('несуществующий сотрудник — 404, невалидный id — 400, cursor=abc — 400', async () => {
    const id = await createPersona('Валидаторов');

    const missing = await admin.get<ErrorResponse>(`/personas/${crypto.randomUUID()}/history`);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('common.notFound');

    expect((await admin.get(`/personas/not-a-uuid/history`)).status).toBe(400);
    expect((await admin.get(`/personas/${id}/history?cursor=abc`)).status).toBe(400);
  });

  it('история мягко удалённого сотрудника доступна', async () => {
    const id = await createPersona('Удалёнов');
    await addEntry(id);
    expect((await admin.delete(`/personas/${id}`)).status).toBe(204);

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
  });

  it('ответ сериализуется, id — строка', async () => {
    const id = await createPersona('Сериализов');
    await addEntry(id);

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const [entry] = res.body.items;
    expect(typeof entry!.id).toBe('string');
    expect(entry!.identifierValue).toBe('0012345678');
    expect(entry!.title).toBe('Присвоение карты');
    expect(res.body.nextCursor).toBeNull();
  });
});
