import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { AccessGroupReference, ErrorResponse } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface AccessGroupDetailBody {
  id: string;
  name: string;
  description: string | null;
  slot: number;
  items: Array<{ deviceId: string; deviceName: string; scheduleId: string; scheduleName: string }>;
  createdAt: string;
  updatedAt: string;
}

interface DeviceBody {
  id: string;
  name: string;
}

interface ScheduleDetailBody {
  id: string;
  name: string;
}

describe('AccessGroupsController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('access-groups');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function createDevice(name: string): Promise<DeviceBody> {
    const res = await e2e.superadmin().post<DeviceBody>('/devices', { name });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function createSchedule(name: string): Promise<ScheduleDetailBody> {
    const res = await e2e.superadmin().post<ScheduleDetailBody>('/schedules', {
      name,
      description: null,
      intervals: [],
    });
    expect(res.status).toBe(201);
    return res.body;
  }

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();

    const res = await anon.get('/access-groups');

    expect(res.status).toBe(401);
  });

  it('GET /access-groups без accessGroups.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/access-groups');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /access-groups/reference без accessGroups.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/access-groups/reference');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /access-groups/:id без accessGroups.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>(`/access-groups/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /access-groups без accessGroups.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>('/access-groups', {
      name: 'Группа 1',
      description: null,
      items: [],
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /access-groups/:id без accessGroups.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/access-groups/${randomUUID()}`, {
      name: 'X',
      description: null,
      items: [],
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('DELETE /access-groups/:id без accessGroups.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.delete<ErrorResponse>(`/access-groups/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /access-groups с accessGroups.view — 200, а мутации — 403', async () => {
    const viewer = await e2e.operator(['accessGroups.view']);

    const list = await viewer.get('/access-groups');
    expect(list.status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/access-groups', {
      name: 'Группа-viewer',
      description: null,
      items: [],
    });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('GET /access-groups/not-a-uuid — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['accessGroups.view']);

    const res = await viewer.get<ErrorResponse>('/access-groups/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('GET /access-groups/:id с несуществующим uuid — 404 common.notFound', async () => {
    const viewer = await e2e.operator(['accessGroups.view']);

    const res = await viewer.get<ErrorResponse>(`/access-groups/${randomUUID()}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('common.notFound');
  });

  it('/access-groups/reference отвечает 200, а не 400 — маршрут не перекрыт :id', async () => {
    const viewer = await e2e.operator(['accessGroups.view']);

    const res = await viewer.get<AccessGroupReference>('/access-groups/reference');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.devices)).toBe(true);
    expect(Array.isArray(res.body.schedules)).toBe(true);
  });

  it('/access-groups/reference доступен оператору только с accessGroups.view, без devices.view/schedules.view', async () => {
    const device = await createDevice(`Справочник-устройство-${Date.now()}`);
    const schedule = await createSchedule(`Справочник-расписание-${Date.now()}`);

    const operator = await e2e.operator(['accessGroups.view']);

    const reference = await operator.get<AccessGroupReference>('/access-groups/reference');
    expect(reference.status).toBe(200);
    expect(reference.body.devices.some((item) => item.id === device.id)).toBe(true);
    expect(reference.body.schedules.some((item) => item.id === schedule.id)).toBe(true);
    // Только id и name — никаких других полей устройства/расписания.
    for (const item of reference.body.devices) {
      expect(Object.keys(item).sort()).toEqual(['id', 'name']);
    }
    for (const item of reference.body.schedules) {
      expect(Object.keys(item).sort()).toEqual(['id', 'name']);
    }

    const devicesList = await operator.get<ErrorResponse>('/devices');
    expect(devicesList.status).toBe(403);
    const schedulesList = await operator.get<ErrorResponse>('/schedules');
    expect(schedulesList.status).toBe(403);
  });

  it('полный цикл с accessGroups.manage: POST -> GET -> PUT -> DELETE, тело ответа — ровно поля AccessGroupDetail', async () => {
    const device = await createDevice(`Устройство-${Date.now()}`);
    const schedule = await createSchedule(`Расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-${Date.now()}`,
      description: 'Описание',
      items: [{ deviceId: device.id, scheduleId: schedule.id }],
    });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(
      ['id', 'name', 'description', 'slot', 'items', 'createdAt', 'updatedAt'].sort(),
    );
    expect(created.body.items).toHaveLength(1);
    expect(created.body.items[0]).toEqual({
      deviceId: device.id,
      deviceName: device.name,
      scheduleId: schedule.id,
      scheduleName: schedule.name,
    });

    const fetched = await manager.get<AccessGroupDetailBody>(`/access-groups/${created.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.items[0]?.deviceName).toBe(device.name);

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: newName,
      description: null,
      items: [],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);
    expect(updated.body.items).toHaveLength(0);

    const removed = await manager.delete(`/access-groups/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/access-groups/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });

  it('сохранение без изменений не пишет событие accessGroup.updated повторно', async () => {
    const device = await createDevice(`Неизменное-устройство-${Date.now()}`);
    const schedule = await createSchedule(`Неизменное-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Без-изменений-${Date.now()}`,
      description: null,
      items: [{ deviceId: device.id, scheduleId: schedule.id }],
    });
    expect(created.status).toBe(201);

    const before = await e2e.prisma.event.count({ where: { type: 'accessGroup.updated' } });

    const resaved = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: created.body.name,
      description: created.body.description,
      items: [{ deviceId: device.id, scheduleId: schedule.id }],
    });
    expect(resaved.status).toBe(200);

    const after = await e2e.prisma.event.count({ where: { type: 'accessGroup.updated' } });
    expect(after).toBe(before);
  });

  it('устройство повторяется в составе — 400 common.validation, fieldErrors указывает на второй элемент', async () => {
    const device = await createDevice(`Повтор-устройство-${Date.now()}`);
    const scheduleA = await createSchedule(`Повтор-расписание-А-${Date.now()}`);
    const scheduleB = await createSchedule(`Повтор-расписание-Б-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const res = await manager.post<ErrorResponse>('/access-groups', {
      name: `Повтор-${Date.now()}`,
      description: null,
      items: [
        { deviceId: device.id, scheduleId: scheduleA.id },
        { deviceId: device.id, scheduleId: scheduleB.id },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
    expect(res.body.fieldErrors?.['items.1.deviceId']).toBeTruthy();
  });

  it('несуществующее устройство в составе — 422 accessGroup.itemReferenceMissing, fieldErrors на нужный элемент', async () => {
    const schedule = await createSchedule(`Пропавшее-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const res = await manager.post<ErrorResponse>('/access-groups', {
      name: `Пропавшее-устройство-${Date.now()}`,
      description: null,
      items: [{ deviceId: randomUUID(), scheduleId: schedule.id }],
    });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('accessGroup.itemReferenceMissing');
    expect(res.body.fieldErrors?.['items.0.deviceId']).toBeTruthy();
  });

  it('дубль имени группы — 409 accessGroup.nameTaken, fieldErrors.name', async () => {
    const manager = await e2e.operator(['accessGroups.manage']);
    const name = `Дубль-группы-${Date.now()}`;

    const first = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name,
      description: null,
      items: [],
    });
    expect(first.status).toBe(201);

    const second = await manager.post<ErrorResponse>('/access-groups', {
      name,
      description: null,
      items: [],
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('accessGroup.nameTaken');
    expect(second.body.fieldErrors?.name).toBeTruthy();
  });

  it('изменение полностью заменяет состав группы', async () => {
    const deviceA = await createDevice(`Замена-устройство-А-${Date.now()}`);
    const deviceB = await createDevice(`Замена-устройство-Б-${Date.now()}`);
    const schedule = await createSchedule(`Замена-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Замена-состава-${Date.now()}`,
      description: null,
      items: [{ deviceId: deviceA.id, scheduleId: schedule.id }],
    });
    expect(created.body.items).toHaveLength(1);

    const updated = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: created.body.name,
      description: null,
      items: [{ deviceId: deviceB.id, scheduleId: schedule.id }],
    });

    expect(updated.status).toBe(200);
    expect(updated.body.items).toHaveLength(1);
    expect(updated.body.items[0]?.deviceId).toBe(deviceB.id);
  });

  it('устройство из группы доступа удаляется через API устройств только с подтверждением', async () => {
    const device = await createDevice(`В-группе-устройство-${Date.now()}`);
    const schedule = await createSchedule(`В-группе-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'devices.manage']);

    await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-держит-устройство-${Date.now()}`,
      description: null,
      items: [{ deviceId: device.id, scheduleId: schedule.id }],
    });

    const res = await manager.delete<ErrorResponse>(`/devices/${device.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.inUse');
    expect(res.body.confirmable).toBe(true);

    const confirmed = await manager.delete(`/devices/${device.id}?detachAccessGroups=true`);
    expect(confirmed.status).toBe(204);
  });

  it('расписание из группы доступа нельзя удалить через API расписаний', async () => {
    const device = await createDevice(`Держит-расписание-устройство-${Date.now()}`);
    const schedule = await createSchedule(`В-группе-расписание-Б-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'schedules.manage']);

    await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-держит-расписание-${Date.now()}`,
      description: null,
      items: [{ deviceId: device.id, scheduleId: schedule.id }],
    });

    const res = await manager.delete<ErrorResponse>(`/schedules/${schedule.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('schedule.inUse');
  });
});
