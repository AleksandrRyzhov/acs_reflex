import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DevicePlacementReference, ErrorResponse, TerritoryItem } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../../testing/e2e-app';

describe('PUT /devices/:id/placement, GET /devices/placement-reference (e2e)', () => {
  let e2e: E2eApp;
  let deviceId: string;
  let office: number;
  let hall: number;

  beforeAll(async () => {
    e2e = await createE2eApp('device-placement');
    deviceId = (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Вход' } })).id;
    office = (await e2e.prisma.territory.create({ data: { name: 'Офис' } })).id;
    hall = (await e2e.prisma.territory.create({ data: { name: 'Холл' } })).id;
    await e2e.prisma.territory.create({ data: { name: 'Архив', deletedAt: new Date() } });
  });

  afterAll(async () => {
    await e2e?.close();
  });

  const body = () => ({ territoryId: office, outerTerritoryId: hall, terminalDirection: 'in', buttonDirection: 'out' });

  it('без devices.manage — 403', async () => {
    const viewer = await e2e.operator(['devices.view', 'territories.manage']);

    const res = await viewer.put<ErrorResponse>(`/devices/${deviceId}/placement`, body());

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('направление без зоны — 400 с fieldErrors.territoryId', async () => {
    const manager = await e2e.operator(['devices.manage']);

    const res = await manager.put<ErrorResponse>(`/devices/${deviceId}/placement`, {
      territoryId: null,
      outerTerritoryId: null,
      terminalDirection: 'in',
      buttonDirection: null,
    });

    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.territoryId).toBe('Выберите зону двери');
  });

  it('с devices.manage — размещение сохраняется; GET /devices/:id отдаёт его с именами', async () => {
    const manager = await e2e.operator(['devices.manage']);

    const saved = await manager.put<DeviceItem>(`/devices/${deviceId}/placement`, body());
    expect(saved.status).toBe(200);

    const res = await manager.get<DeviceItem>(`/devices/${deviceId}`);
    expect(res.body.placement).toEqual({
      territory: { id: office, name: 'Офис', deleted: false },
      outer: { id: hall, name: 'Холл', deleted: false },
      terminalDirection: 'in',
      buttonDirection: 'out',
    });

    const list = await manager.get<DeviceItem[]>('/devices');
    expect(list.body.find((device) => device.id === deviceId)?.placement?.territory.name).toBe('Офис');
  });

  it('GET /territories — deviceCount по зоне двери', async () => {
    const viewer = await e2e.operator(['territories.view']);

    const res = await viewer.get<TerritoryItem[]>('/territories');

    const counts = Object.fromEntries(res.body.map((territory) => [territory.name, territory.deviceCount]));
    expect(counts).toEqual({ Офис: 1, Холл: 0 });
  });

  it('справочник зон: devices.manage без territories.view — 200, нескрытые по имени', async () => {
    const manager = await e2e.operator(['devices.manage']);

    const res = await manager.get<DevicePlacementReference>('/devices/placement-reference');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      territories: [
        { id: office, name: 'Офис' },
        { id: hall, name: 'Холл' },
      ],
    });
  });

  it('справочник зон без devices.manage — 403', async () => {
    const viewer = await e2e.operator(['devices.view', 'territories.manage']);

    const res = await viewer.get<ErrorResponse>('/devices/placement-reference');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });
});
