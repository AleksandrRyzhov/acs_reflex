import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface DepartmentItemBody {
  id: string;
  name: string;
  parentId: string | null;
  path: string;
  depth: number;
  sortOrder: number;
  childCount: number;
  createdAt: string;
  updatedAt: string;
}

describe('DepartmentsController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('departments');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();

    const res = await anon.get('/departments');

    expect(res.status).toBe(401);
  });

  it('GET /departments без departments.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/departments');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /departments/:id без departments.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>(`/departments/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /departments без departments.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>('/departments', { name: 'Бухгалтерия', parentId: null });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /departments/:id без departments.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/departments/${randomUUID()}`, { name: 'X' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('DELETE /departments/:id без departments.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.delete<ErrorResponse>(`/departments/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /departments с departments.view — 200, а мутации — 403', async () => {
    const viewer = await e2e.operator(['departments.view']);

    const list = await viewer.get('/departments');
    expect(list.status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/departments', { name: 'Отдел-viewer', parentId: null });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('GET /departments/not-a-uuid — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['departments.view']);

    const res = await viewer.get<ErrorResponse>('/departments/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('GET /departments/:id с несуществующим uuid — 404 common.notFound', async () => {
    const viewer = await e2e.operator(['departments.view']);

    const res = await viewer.get<ErrorResponse>(`/departments/${randomUUID()}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('common.notFound');
  });

  it('POST /departments с несуществующим parentId — 422 department.parentNotFound', async () => {
    const manager = await e2e.operator(['departments.manage']);

    const res = await manager.post<ErrorResponse>('/departments', { name: 'Сирота', parentId: randomUUID() });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('department.parentNotFound');
  });

  it('полный цикл с departments.manage: POST -> PUT -> DELETE, тело ответа — ровно поля DepartmentItem', async () => {
    const manager = await e2e.operator(['departments.manage']);

    const created = await manager.post<DepartmentItemBody>('/departments', {
      name: `Отдел-${Date.now()}`,
      parentId: null,
    });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(
      ['id', 'name', 'parentId', 'path', 'depth', 'sortOrder', 'childCount', 'createdAt', 'updatedAt'].sort(),
    );

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<DepartmentItemBody>(`/departments/${created.body.id}`, { name: newName });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);

    const removed = await manager.delete(`/departments/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/departments/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });

  it('POST /departments/:id/move без departments.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>(`/departments/${randomUUID()}/move`, {
      parentId: null,
      index: 0,
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /departments/:id/move с невалидным телом — 400 common.validation', async () => {
    const manager = await e2e.operator(['departments.manage']);

    const res = await manager.post<ErrorResponse>(`/departments/${randomUUID()}/move`, {
      parentId: null,
      index: -1,
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('POST /departments/:id/move перемещает узел на верхний уровень', async () => {
    const manager = await e2e.operator(['departments.manage']);

    const root = await manager.post<DepartmentItemBody>('/departments', {
      name: `MoveRoot-${Date.now()}`,
      parentId: null,
    });
    const child = await manager.post<DepartmentItemBody>('/departments', {
      name: `MoveChild-${Date.now()}`,
      parentId: root.body.id,
    });

    const moved = await manager.post<DepartmentItemBody>(`/departments/${child.body.id}/move`, {
      parentId: null,
      index: 0,
    });

    expect(moved.status).toBe(201);
    expect(moved.body.parentId).toBeNull();
    expect(moved.body.path).toBe('');
  });

  it('DELETE подразделения с вложенными — 409 department.hasChildren', async () => {
    const manager = await e2e.operator(['departments.manage']);

    const parent = await manager.post<DepartmentItemBody>('/departments', {
      name: `Родитель-${Date.now()}`,
      parentId: null,
    });
    await manager.post<DepartmentItemBody>('/departments', {
      name: `Дочерний-${Date.now()}`,
      parentId: parent.body.id,
    });

    const res = await manager.delete<ErrorResponse>(`/departments/${parent.body.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('department.hasChildren');
  });
});
