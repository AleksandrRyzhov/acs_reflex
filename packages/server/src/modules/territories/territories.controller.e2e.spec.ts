import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, TerritoryItem, TerritoryLayout } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';

describe('TerritoriesController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('territories');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  /** Каждый маршрут модуля — для проверки «без права — 403». */
  const routes: Array<{ name: string; call: (client: E2eClient) => Promise<{ status: number; body: unknown }> }> = [
    { name: 'GET /territories', call: (client) => client.get('/territories') },
    { name: 'GET /territories?deleted=true', call: (client) => client.get('/territories', { deleted: 'true' }) },
    { name: 'GET /territories/layout', call: (client) => client.get('/territories/layout') },
    { name: 'GET /territories/:id', call: (client) => client.get('/territories/1') },
    { name: 'POST /territories', call: (client) => client.post('/territories', { name: 'Офис' }) },
    { name: 'PUT /territories/:id', call: (client) => client.put('/territories/1', { name: 'Офис' }) },
    { name: 'DELETE /territories/:id', call: (client) => client.delete('/territories/1') },
    { name: 'POST /territories/:id/restore', call: (client) => client.post('/territories/1/restore') },
  ];

  for (const route of routes) {
    it(`${route.name} без прав — 403 permission.denied`, async () => {
      const noPermissions = await e2e.operator([]);

      const res = await route.call(noPermissions);

      expect(res.status).toBe(403);
      expect((res.body as ErrorResponse).code).toBe('permission.denied');
    });
  }

  it('GET /territories/abc — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['territories.view']);

    const res = await viewer.get<ErrorResponse>('/territories/abc');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('номер больше INT — 400, а не 500 от Postgres', async () => {
    const viewer = await e2e.operator(['territories.view']);

    const res = await viewer.get<ErrorResponse>('/territories/2147483648');

    expect(res.status).toBe(400);
  });

  it('GET /territories/:id с несуществующим номером — 404 territory.notFound', async () => {
    const viewer = await e2e.operator(['territories.view']);

    const res = await viewer.get<ErrorResponse>('/territories/999999');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('territory.notFound');
  });

  it('с territories.view — чтение 200, изменения 403', async () => {
    const viewer = await e2e.operator(['territories.view']);

    expect((await viewer.get('/territories')).status).toBe(200);
    expect((await viewer.get('/territories', { deleted: 'true' })).status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/territories', { name: 'Зона-viewer' });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('полный цикл с territories.manage: создать → изменить → скрыть → восстановить', async () => {
    const manager = await e2e.operator(['territories.manage']);

    const created = await manager.post<TerritoryItem>('/territories', { name: 'Склад', description: '  ' });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(
      ['id', 'name', 'description', 'deleted', 'deviceCount', 'createdAt', 'updatedAt'].sort(),
    );
    expect(typeof created.body.id).toBe('number');
    expect(created.body.description).toBeNull();
    expect(created.body.deviceCount).toBe(0);
    const id = created.body.id;

    const updated = await manager.put<TerritoryItem>(`/territories/${id}`, { name: 'Склад 2', description: 'Цех' });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Склад 2');

    const duplicate = await manager.post<ErrorResponse>('/territories', { name: 'Склад 2' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('territory.nameTaken');

    expect((await manager.delete(`/territories/${id}`)).status).toBe(204);

    const list = await manager.get<TerritoryItem[]>('/territories');
    expect(list.body.some((item) => item.id === id)).toBe(false);
    const hidden = await manager.get<TerritoryItem[]>('/territories', { deleted: 'true' });
    expect(hidden.body.find((item) => item.id === id)?.deleted).toBe(true);

    const restored = await manager.post<TerritoryItem>(`/territories/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.deleted).toBe(false);
  });

  describe('GET /territories/layout', () => {
    it('оператор только с territories.view — 200, а GET /devices ему — 403', async () => {
      const viewer = await e2e.operator(['territories.view']);

      expect((await viewer.get('/territories/layout')).status).toBe(200);

      const devices = await viewer.get<ErrorResponse>('/devices');
      expect(devices.status).toBe(403);
      expect(devices.body.code).toBe('permission.denied');
    });

    it('нескрытые зоны и все двери по имени; размещение — с именами зон, неразмещённая — null', async () => {
      const zone = await e2e.prisma.territory.create({ data: { name: 'Схема-офис', description: 'Второй этаж' } });
      const hidden = await e2e.prisma.territory.create({ data: { name: 'Схема-скрытая', deletedAt: new Date() } });
      const placed = await e2e.prisma.device.create({
        data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Схема Б', territoryId: zone.id, terminalDirection: 'in', buttonDirection: 'out' },
      });
      const free = await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Схема А' } });
      const viewer = await e2e.operator(['territories.view']);

      const res = await viewer.get<TerritoryLayout>('/territories/layout');

      expect(res.status).toBe(200);
      expect(res.body.territories.some((item) => item.id === hidden.id)).toBe(false);
      const office = res.body.territories.find((item) => item.id === zone.id);
      expect(office?.deviceCount).toBe(1);
      expect(office?.description).toBe('Второй этаж');

      const names = res.body.doors.map((door) => door.deviceName);
      expect(names.indexOf('Схема А')).toBeLessThan(names.indexOf('Схема Б'));
      expect(res.body.doors.find((door) => door.deviceId === free.id)).toEqual({
        deviceId: free.id,
        deviceName: 'Схема А',
        placement: null,
      });
      expect(res.body.doors.find((door) => door.deviceId === placed.id)?.placement).toEqual({
        territory: { id: zone.id, name: 'Схема-офис', deleted: false },
        outer: null,
        terminalDirection: 'in',
        buttonDirection: 'out',
      });
    });
  });
});
