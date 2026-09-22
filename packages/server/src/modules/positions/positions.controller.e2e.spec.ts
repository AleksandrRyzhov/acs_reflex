import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface PositionItemBody {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

describe('PositionsController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('positions');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();

    const res = await anon.get('/positions');

    expect(res.status).toBe(401);
  });

  it('GET /positions без positions.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/positions');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /positions/:id без positions.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>(`/positions/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /positions без positions.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>('/positions', { name: 'Охранник' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /positions/:id без positions.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/positions/${randomUUID()}`, { name: 'X' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('DELETE /positions/:id без positions.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.delete<ErrorResponse>(`/positions/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /positions с positions.view — 200, а мутации — 403', async () => {
    const viewer = await e2e.operator(['positions.view']);

    const list = await viewer.get('/positions');
    expect(list.status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/positions', { name: 'Должность-viewer' });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('GET /positions/not-a-uuid — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['positions.view']);

    const res = await viewer.get<ErrorResponse>('/positions/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('GET /positions/:id с несуществующим uuid — 404 common.notFound', async () => {
    const viewer = await e2e.operator(['positions.view']);

    const res = await viewer.get<ErrorResponse>(`/positions/${randomUUID()}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('common.notFound');
  });

  it('полный цикл с positions.manage: POST -> PUT -> DELETE, тело ответа — ровно поля PositionItem', async () => {
    const manager = await e2e.operator(['positions.manage']);

    const created = await manager.post<PositionItemBody>('/positions', { name: `Должность-${Date.now()}` });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(['id', 'name', 'createdAt', 'updatedAt'].sort());

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<PositionItemBody>(`/positions/${created.body.id}`, { name: newName });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);

    const removed = await manager.delete(`/positions/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/positions/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });
});
