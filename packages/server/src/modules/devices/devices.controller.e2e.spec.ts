import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface DeviceItemBody {
  id: string;
  name: string;
  accessGroupCount: number;
  configured: boolean;
  placement: unknown;
  createdAt: string;
  updatedAt: string;
}

describe('DevicesController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('devices');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();

    const res = await anon.get('/devices');

    expect(res.status).toBe(401);
  });

  it('GET /devices без devices.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/devices');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /devices/:id без devices.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>(`/devices/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /devices без devices.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>('/devices', { name: 'Проходная 1' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /devices/:id без devices.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/devices/${randomUUID()}`, { name: 'X' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('DELETE /devices/:id без devices.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.delete<ErrorResponse>(`/devices/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /devices с devices.view — 200, а мутации — 403', async () => {
    const viewer = await e2e.operator(['devices.view']);

    const list = await viewer.get('/devices');
    expect(list.status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/devices', { name: 'Проходная-viewer' });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('GET /devices/not-a-uuid — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['devices.view']);

    const res = await viewer.get<ErrorResponse>('/devices/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('GET /devices/:id с несуществующим uuid — 404 common.notFound', async () => {
    const viewer = await e2e.operator(['devices.view']);

    const res = await viewer.get<ErrorResponse>(`/devices/${randomUUID()}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('common.notFound');
  });

  it('полный цикл с devices.manage: POST -> PUT -> DELETE, тело ответа — ровно поля DeviceItem', async () => {
    const manager = await e2e.operator(['devices.manage']);

    const created = await manager.post<DeviceItemBody>('/devices', { name: `Проходная-${Date.now()}` });
    expect(created.status).toBe(201);
    // Пароль и сертификат — только признаком и отпечатком (шаг 92).
    expect(Object.keys(created.body).sort()).toEqual(
      [
        'id',
        'name',
        'accessGroupCount',
        'configured',
        'host',
        'port',
        'scheme',
        'login',
        'hasPassword',
        'passagePhotos',
        'passageConfirmation',
        'passageKind',
        'enabled',
        'adoptionState',
        'certificateFingerprint',
        'placement',
        'model',
        'serialNumber',
        'macAddress',
        'firmwareVersion',
        'createdAt',
        'updatedAt',
      ].sort(),
    );
    expect(created.body.accessGroupCount).toBe(0);
    // Новое устройство не размещено (шаг 131).
    expect(created.body.placement).toBeNull();
    // Новое устройство — «не настроено», пока нет адреса, логина и пароля.
    expect(created.body.configured).toBe(false);

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<DeviceItemBody>(`/devices/${created.body.id}`, { name: newName });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);

    const removed = await manager.delete(`/devices/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/devices/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });
});
