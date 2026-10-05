import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaCardInfo, PersonaDetail } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';

describe('PersonaCardsController (e2e)', () => {
  let e2e: E2eApp;
  let personaId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-cards');

    const admin = e2e.superadmin();
    const department = await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null });
    const accessGroup = await admin.post<{ id: string }>('/access-groups', {
      name: 'Группа',
      description: null,
      items: [],
    });
    const persona = await admin.post<PersonaDetail>('/personas', {
      lastName: 'Иванов',
      firstName: 'Иван',
      middleName: null,
      departmentId: department.body.id,
      accessGroupId: accessGroup.body.id,
    });
    expect(persona.status).toBe(201);
    personaId = persona.body.id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('поиск по карте: владелец по точному номеру, часть номера и чужой номер — 404', async () => {
    const assigned = await e2e.superadmin().post<PersonaCardInfo>(`/personas/${personaId}/cards`, { number: '7712345601' });
    expect(assigned.status).toBe(201);

    const viewer = await e2e.operator(['personas.view']);
    const found = await viewer.get<{ personaId: string; fio: string }>('/personas/by-card', { number: '7712 345 601' });
    expect(found.status).toBe(200);
    expect(found.body).toEqual({ personaId, fio: 'Иванов Иван' });

    const partial = await viewer.get<ErrorResponse>('/personas/by-card', { number: '7712345' });
    expect(partial.status).toBe(404);
    expect(partial.body.code).toBe('persona.cardNotFound');
    expect(partial.body.message).toBe('Карта 7712345 в системе не найдена');

    expect((await viewer.get<ErrorResponse>('/personas/by-card', { number: 'abc' })).status).toBe(400);
    const nobody = await e2e.operator([]);
    expect((await nobody.get<ErrorResponse>('/personas/by-card', { number: '7712345601' })).status).toBe(403);

    // Карту отзываем: соседние тесты считают карты этого сотрудника.
    expect((await e2e.superadmin().delete(`/personas/${personaId}/cards/${assigned.body.id}`)).status).toBe(204);
  });

  it('без personas.update — 403', async () => {
    const viewer = await e2e.operator(['personas.view']);

    const assign = await viewer.post<ErrorResponse>(`/personas/${personaId}/cards`, { number: '100200' });
    expect(assign.status).toBe(403);

    const revoke = await viewer.delete<ErrorResponse>(`/personas/${personaId}/cards/${crypto.randomUUID()}`);
    expect(revoke.status).toBe(403);
  });

  it('невалидный номер — 400 с fieldErrors.number', async () => {
    const manager = await e2e.operator(['personas.update']);
    const res = await manager.post<ErrorResponse>(`/personas/${personaId}/cards`, { number: '12-AB' });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.number).toBeDefined();
  });

  it('выдача → карта в деталях → отзыв — 204', async () => {
    const manager = await e2e.operator(['personas.update', 'personas.view']);

    const assigned = await manager.post<PersonaCardInfo>(`/personas/${personaId}/cards`, { number: '0012 345 678' });
    expect(assigned.status).toBe(201);
    expect(assigned.body.number).toBe('0012345678');

    const detail = await manager.get<PersonaDetail>(`/personas/${personaId}`);
    expect(detail.body.cards.map((card) => card.number)).toEqual(['0012345678']);

    const revoked = await manager.delete(`/personas/${personaId}/cards/${assigned.body.id}`);
    expect(revoked.status).toBe(204);
  });
});
