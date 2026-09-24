import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaDetail, PersonaPlateInfo } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';

describe('PersonaPlatesController (e2e)', () => {
  let e2e: E2eApp;
  let personaId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-plates');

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

  it('без personas.update — 403', async () => {
    const viewer = await e2e.operator(['personas.view']);

    const assign = await viewer.post<ErrorResponse>(`/personas/${personaId}/plates`, { number: 'А123ВС77' });
    expect(assign.status).toBe(403);

    const revoke = await viewer.delete<ErrorResponse>(`/personas/${personaId}/plates/${crypto.randomUUID()}`);
    expect(revoke.status).toBe(403);
  });

  it('буквы вне таблицы — 400 с fieldErrors.number', async () => {
    const manager = await e2e.operator(['personas.update']);
    const res = await manager.post<ErrorResponse>(`/personas/${personaId}/plates`, { number: 'Д123ДД77' });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.number).toBeDefined();
  });

  it('закрепление → номер в деталях → открепление — 204', async () => {
    const manager = await e2e.operator(['personas.update', 'personas.view']);

    const assigned = await manager.post<PersonaPlateInfo>(`/personas/${personaId}/plates`, { number: 'а 123 вс-77' });
    expect(assigned.status).toBe(201);
    expect(assigned.body).toMatchObject({ number: 'A123BC77', originalNumber: 'а 123 вс-77' });

    const detail = await manager.get<PersonaDetail>(`/personas/${personaId}`);
    expect(detail.body.plates.map((plate) => plate.number)).toEqual(['A123BC77']);

    const revoked = await manager.delete(`/personas/${personaId}/plates/${assigned.body.id}`);
    expect(revoked.status).toBe(204);
  });
});
