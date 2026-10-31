import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { AccessGroupDetailZone, AccessGroupReference, ErrorResponse } from '@reflex/shared';
import { zonesPayload } from '../../testing/access-grants';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';
import { effectiveGrantsSql } from './effective-grants.sql';

interface AccessGroupDetailBody {
  id: string;
  name: string;
  description: string | null;
  slot: number;
  zones: AccessGroupDetailZone[];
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

  async function createZone(name: string): Promise<{ id: number; name: string }> {
    return e2e.prisma.territory.create({ data: { name }, select: { id: true, name: true } });
  }

  /** Группы, которые пускают через дверь сейчас. */
  async function groupsOf(deviceId: string): Promise<string[]> {
    const rows = await e2e.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT g.access_group_id AS id FROM (${effectiveGrantsSql({ deviceId })}) g`;
    return rows.map((row) => row.id).sort();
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
      zones: [],
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /access-groups/:id без accessGroups.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/access-groups/${randomUUID()}`, {
      name: 'X',
      description: null,
      zones: [],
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
      zones: [],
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
    expect(Array.isArray(res.body.territories)).toBe(true);
    expect(Array.isArray(res.body.schedules)).toBe(true);
  });

  it('/access-groups/reference доступен оператору только с accessGroups.view, без territories.view/schedules.view', async () => {
    const device = await createDevice(`Справочник-устройство-${Date.now()}`);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: randomUUID() }]);
    const schedule = await createSchedule(`Справочник-расписание-${Date.now()}`);
    const hidden = await e2e.prisma.territory.create({ data: { name: `Скрытая-${Date.now()}`, deletedAt: new Date() } });

    const operator = await e2e.operator(['accessGroups.view']);

    const reference = await operator.get<AccessGroupReference>('/access-groups/reference');
    expect(reference.status).toBe(200);
    const zone = reference.body.territories.find((item) => item.id === zones[0]!.territoryId);
    expect(zone?.doors).toEqual([{ id: device.id, name: device.name }]);
    expect(reference.body.territories.some((item) => item.id === hidden.id)).toBe(false);
    expect(reference.body.schedules.some((item) => item.id === schedule.id)).toBe(true);
    // Только id, name и двери — никаких других полей зоны/двери/расписания.
    for (const item of reference.body.territories) {
      expect(Object.keys(item).sort()).toEqual(['doors', 'id', 'name']);
      for (const door of item.doors) expect(Object.keys(door).sort()).toEqual(['id', 'name']);
    }
    for (const item of reference.body.schedules) {
      expect(Object.keys(item).sort()).toEqual(['id', 'name']);
    }

    const territoriesList = await operator.get<ErrorResponse>('/territories');
    expect(territoriesList.status).toBe(403);
    const schedulesList = await operator.get<ErrorResponse>('/schedules');
    expect(schedulesList.status).toBe(403);
  });

  it('полный цикл с accessGroups.manage: POST -> GET -> PUT -> DELETE, тело ответа — ровно поля AccessGroupDetail', async () => {
    const device = await createDevice(`Устройство-${Date.now()}`);
    const schedule = await createSchedule(`Расписание-${Date.now()}`);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const zone = await e2e.prisma.territory.findUniqueOrThrow({ where: { id: zones[0]!.territoryId } });
    const manager = await e2e.operator(['accessGroups.manage']);

    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-${Date.now()}`,
      description: 'Описание',
      zones,
    });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(
      ['id', 'name', 'description', 'slot', 'zones', 'createdAt', 'updatedAt'].sort(),
    );
    expect(created.body.zones).toHaveLength(1);
    expect(created.body.zones[0]).toEqual({
      territoryId: zone.id,
      territoryName: zone.name,
      scheduleId: schedule.id,
      scheduleName: schedule.name,
      allDoors: false,
      doors: [{ deviceId: device.id, deviceName: device.name }],
    });

    const fetched = await manager.get<AccessGroupDetailBody>(`/access-groups/${created.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.zones[0]?.doors[0]?.deviceName).toBe(device.name);

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: newName,
      description: null,
      zones: [],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);
    expect(updated.body.zones).toHaveLength(0);

    const removed = await manager.delete(`/access-groups/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/access-groups/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });

  it('список: число зон и дверей, через которые группа пускает', async () => {
    const schedule = await createSchedule(`Счётчики-расписание-${Date.now()}`);
    const office = await createZone(`Счётчики-офис-${Date.now()}`);
    for (const name of ['А', 'Б', 'В']) {
      await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: `Счётчики-дверь-${name}-${Date.now()}`, territoryId: office.id } });
    }
    const empty = await createZone(`Счётчики-пустая-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.view', 'accessGroups.manage']);
    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Счётчики-${Date.now()}`,
      zones: [
        { territoryId: office.id, scheduleId: schedule.id, allDoors: true },
        { territoryId: empty.id, scheduleId: schedule.id, allDoors: true },
      ],
    });
    expect(created.status).toBe(201);
    // «Все двери» — текущие двери зоны; у пустой зоны дверей нет.
    expect(created.body.zones.map((zone) => zone.doors.length).sort()).toEqual([0, 3]);

    const list = await manager.get<Array<{ id: string; zoneCount: number; doorCount: number }>>('/access-groups');
    expect(list.body.find((group) => group.id === created.body.id)).toMatchObject({ zoneCount: 2, doorCount: 3 });
  });

  it('сохранение без изменений не пишет событие accessGroup.updated повторно', async () => {
    const device = await createDevice(`Неизменное-устройство-${Date.now()}`);
    const schedule = await createSchedule(`Неизменное-расписание-${Date.now()}`);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const manager = await e2e.operator(['accessGroups.manage']);

    const created = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Без-изменений-${Date.now()}`,
      description: null,
      zones,
    });
    expect(created.status).toBe(201);

    const before = await e2e.prisma.event.count({ where: { type: 'accessGroup.updated' } });

    const resaved = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: created.body.name,
      description: created.body.description,
      zones,
    });
    expect(resaved.status).toBe(200);

    const after = await e2e.prisma.event.count({ where: { type: 'accessGroup.updated' } });
    expect(after).toBe(before);
  });

  it('зона повторяется в составе — 400 common.validation, fieldErrors указывает на второй элемент', async () => {
    const zone = await createZone(`Повтор-зона-${Date.now()}`);
    const scheduleA = await createSchedule(`Повтор-расписание-А-${Date.now()}`);
    const scheduleB = await createSchedule(`Повтор-расписание-Б-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const res = await manager.post<ErrorResponse>('/access-groups', {
      name: `Повтор-${Date.now()}`,
      description: null,
      zones: [
        { territoryId: zone.id, scheduleId: scheduleA.id, allDoors: true },
        { territoryId: zone.id, scheduleId: scheduleB.id, allDoors: true },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
    expect(res.body.fieldErrors?.['zones.1.territoryId']).toBeTruthy();
  });

  it('«выбранные» без дверей — 400 по полю дверей; у «всех дверей» список дверей отбрасывается', async () => {
    const device = await createDevice(`Выбор-устройство-${Date.now()}`);
    const schedule = await createSchedule(`Выбор-расписание-${Date.now()}`);
    const [zone] = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const manager = await e2e.operator(['accessGroups.manage']);

    const empty = await manager.post<ErrorResponse>('/access-groups', {
      name: `Без-дверей-${Date.now()}`,
      zones: [{ ...zone, deviceIds: [] }],
    });
    expect(empty.status).toBe(400);
    expect(empty.body.fieldErrors?.['zones.0.deviceIds']).toBeTruthy();

    const all = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Все-двери-${Date.now()}`,
      zones: [{ ...zone, allDoors: true }],
    });
    expect(all.status).toBe(201);
    expect(await e2e.prisma.accessGroupZoneDoor.count({ where: { accessGroupId: all.body.id } })).toBe(0);
  });

  it('несуществующая или скрытая зона в составе — 422 accessGroup.itemReferenceMissing, fieldErrors на нужный элемент', async () => {
    const schedule = await createSchedule(`Пропавшее-расписание-${Date.now()}`);
    const hidden = await e2e.prisma.territory.create({ data: { name: `Пропавшая-${Date.now()}`, deletedAt: new Date() } });
    const manager = await e2e.operator(['accessGroups.manage']);

    const res = await manager.post<ErrorResponse>('/access-groups', {
      name: `Пропавшая-зона-${Date.now()}`,
      description: null,
      zones: [
        { territoryId: 2_000_000_000, scheduleId: schedule.id, allDoors: true },
        { territoryId: hidden.id, scheduleId: randomUUID(), allDoors: true },
      ],
    });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('accessGroup.itemReferenceMissing');
    expect(res.body.fieldErrors?.['zones.0.territoryId']).toBeTruthy();
    expect(res.body.fieldErrors?.['zones.1.territoryId']).toBeTruthy();
    expect(res.body.fieldErrors?.['zones.1.scheduleId']).toBeTruthy();
  });

  it('выбранная дверь не из зоны строки — accessGroup.doorNotInZone', async () => {
    const device = await createDevice(`Чужая-дверь-${Date.now()}`);
    const schedule = await createSchedule(`Чужая-расписание-${Date.now()}`);
    await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const other = await createZone(`Чужая-зона-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage']);

    const res = await manager.post<ErrorResponse>('/access-groups', {
      name: `Чужая-${Date.now()}`,
      zones: [{ territoryId: other.id, scheduleId: schedule.id, allDoors: false, deviceIds: [device.id] }],
    });

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('accessGroup.doorNotInZone');
    expect(res.body.params).toMatchObject({ name: device.name, zone: other.name, deviceId: device.id });
    expect(res.body.fieldErrors?.['zones.0.deviceIds']).toBeTruthy();
    expect(await e2e.prisma.accessGroup.count({ where: { name: { startsWith: 'Чужая-' } } })).toBe(0);
  });

  it('дубль имени группы — 409 accessGroup.nameTaken, fieldErrors.name', async () => {
    const manager = await e2e.operator(['accessGroups.manage']);
    const name = `Дубль-группы-${Date.now()}`;

    const first = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name,
      description: null,
      zones: [],
    });
    expect(first.status).toBe(201);

    const second = await manager.post<ErrorResponse>('/access-groups', {
      name,
      description: null,
      zones: [],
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
      zones: await zonesPayload(e2e.prisma, [{ deviceId: deviceA.id, scheduleId: schedule.id }]),
    });
    expect(created.body.zones).toHaveLength(1);

    const updated = await manager.put<AccessGroupDetailBody>(`/access-groups/${created.body.id}`, {
      name: created.body.name,
      description: null,
      zones: await zonesPayload(e2e.prisma, [{ deviceId: deviceB.id, scheduleId: schedule.id }]),
    });

    expect(updated.status).toBe(200);
    expect(updated.body.zones).toHaveLength(1);
    expect(updated.body.zones[0]?.doors.map((door) => door.deviceId)).toEqual([deviceB.id]);
    expect(await e2e.prisma.accessGroupZoneDoor.count({ where: { accessGroupId: created.body.id } })).toBe(1);
  });

  it('дверь, ушедшая в другую зону, перестаёт пускать группу старой зоны и теряет строку выбранных дверей', async () => {
    const device = await createDevice(`Переезд-дверь-${Date.now()}`);
    const schedule = await createSchedule(`Переезд-расписание-${Date.now()}`);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const target = await createZone(`Переезд-зона-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'devices.manage']);
    const group = await manager.post<AccessGroupDetailBody>('/access-groups', { name: `Переезд-${Date.now()}`, zones });
    expect(await groupsOf(device.id)).toEqual([group.body.id]);

    const moved = await manager.put(`/devices/${device.id}/placement`, {
      territoryId: target.id,
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
    });
    expect(moved.status).toBe(200);

    expect(await groupsOf(device.id)).toEqual([]);
    expect(await e2e.prisma.accessGroupZoneDoor.count({ where: { deviceId: device.id } })).toBe(0);
    // Строка группы осталась — пустая, без выбранных дверей.
    expect(await e2e.prisma.accessGroupZone.count({ where: { accessGroupId: group.body.id } })).toBe(1);
    const updated = await e2e.prisma.event.count({ where: { type: 'accessGroup.updated', accessGroupId: group.body.id } });
    expect(updated).toBe(1);

    // Дверь вернули — доступ не воскрес без действия оператора.
    await manager.put(`/devices/${device.id}/placement`, {
      territoryId: zones[0]!.territoryId,
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
    });
    expect(await groupsOf(device.id)).toEqual([]);
  });

  it('зону из группы скрыть нельзя — territory.inGroups со списком групп', async () => {
    const zone = await createZone(`Скрытие-зона-${Date.now()}`);
    const schedule = await createSchedule(`Скрытие-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'territories.manage']);
    const name = `Скрытие-группа-${Date.now()}`;
    await manager.post('/access-groups', { name, zones: [{ territoryId: zone.id, scheduleId: schedule.id, allDoors: true }] });

    const res = await manager.delete<ErrorResponse>(`/territories/${zone.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('territory.inGroups');
    expect(res.body.params?.groups).toBe(name);
    expect(res.body.message).not.toContain('()');
    expect((await e2e.prisma.territory.findUniqueOrThrow({ where: { id: zone.id } })).deletedAt).toBeNull();
  });

  it('устройство из группы доступа удаляется через API устройств только с подтверждением', async () => {
    const device = await createDevice(`В-группе-устройство-${Date.now()}`);
    const schedule = await createSchedule(`В-группе-расписание-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'devices.manage']);

    await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-держит-устройство-${Date.now()}`,
      description: null,
      zones: await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]),
    });

    const res = await manager.delete<ErrorResponse>(`/devices/${device.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.inUse');
    expect(res.body.confirmable).toBe(true);

    const confirmed = await manager.delete(`/devices/${device.id}?detachAccessGroups=true`);
    expect(confirmed.status).toBe(204);
  });

  it('удаление устройства с detach пишет журнал только группам с выбранной дверью', async () => {
    const device = await createDevice(`Удаление-дверь-${Date.now()}`);
    const schedule = await createSchedule(`Удаление-расписание-${Date.now()}`);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]);
    const manager = await e2e.operator(['accessGroups.manage', 'devices.manage']);
    const selected = await manager.post<AccessGroupDetailBody>('/access-groups', { name: `Удаление-выбрана-${Date.now()}`, zones });
    const allDoors = await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Удаление-вся-зона-${Date.now()}`,
      zones: [{ ...zones[0]!, allDoors: true }],
    });
    expect((await groupsOf(device.id)).sort()).toEqual([selected.body.id, allDoors.body.id].sort());

    const res = await manager.delete(`/devices/${device.id}?detachAccessGroups=true`);
    expect(res.status).toBe(204);

    const updated = (groupId: string) => e2e.prisma.event.count({ where: { type: 'accessGroup.updated', accessGroupId: groupId } });
    expect(await updated(selected.body.id)).toBe(1);
    expect(await updated(allDoors.body.id)).toBe(0);
  });

  it('расписание из группы доступа нельзя удалить через API расписаний', async () => {
    const device = await createDevice(`Держит-расписание-устройство-${Date.now()}`);
    const schedule = await createSchedule(`В-группе-расписание-Б-${Date.now()}`);
    const manager = await e2e.operator(['accessGroups.manage', 'schedules.manage']);

    await manager.post<AccessGroupDetailBody>('/access-groups', {
      name: `Группа-держит-расписание-${Date.now()}`,
      description: null,
      zones: await zonesPayload(e2e.prisma, [{ deviceId: device.id, scheduleId: schedule.id }]),
    });

    const res = await manager.delete<ErrorResponse>(`/schedules/${schedule.id}`);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('schedule.inUse');
  });
});
