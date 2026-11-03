import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, IntercomNumberView, IntercomSettingsView, UserIntercomNumber } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';

describe('справочник номеров домофона (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let seq = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('intercom-numbers');
    admin = e2e.superadmin();
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function user(name: string, isActive = true): Promise<{ id: string; displayName: string }> {
    seq += 1;
    const res = await admin.post<{ id: string; displayName: string }>('/users', {
      login: `op${seq}`,
      password: 'Passw0rd!',
      displayName: name,
      permissions: [],
      isActive,
    });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function device(name: string): Promise<{ id: string; name: string }> {
    const res = await admin.post<{ id: string; name: string }>('/devices', { name });
    expect(res.status).toBe(201);
    return res.body;
  }

  function payload(overrides: Record<string, unknown> = {}) {
    return {
      number: String(100 + seq),
      name: 'Начальник производства',
      canOpenDoor: true,
      allTerminals: true,
      recipientIds: [] as string[],
      ...overrides,
    };
  }

  it('без `intercom.manage` — 403', async () => {
    const viewer = await e2e.operator(['users.view', 'devices.view']);
    const list = await viewer.get<ErrorResponse>('/intercom/numbers');
    expect(list.status).toBe(403);
    expect(list.body.code).toBe('permission.denied');

    const create = await viewer.post<ErrorResponse>('/intercom/numbers', payload());
    expect(create.status).toBe(403);
    const settings = await viewer.put<ErrorResponse>('/intercom/settings', { centerNumberId: null });
    expect(settings.status).toBe(403);
    const center = await viewer.put<ErrorResponse>(`/intercom/devices/${randomUUID()}/center`, {
      centerNumberId: null,
      inherit: true,
    });
    expect(center.status).toBe(403);
  });

  it('CRUD', async () => {
    const recipient = await user('Петров П. П.');
    const door = await device(`Дверь ${seq}`);
    const zone = await e2e.prisma.territory.create({ data: { name: `Цех ${seq}` } });

    const created = await admin.post<IntercomNumberView>(
      '/intercom/numbers',
      payload({
        number: '5',
        recipientIds: [recipient.id],
        allTerminals: false,
        deviceIds: [door.id],
        territoryIds: [zone.id],
        canOpenDoor: true,
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.number).toBe('5');
    expect(created.body.name).toBe('Начальник производства');
    expect(created.body.canOpenDoor).toBe(true);
    expect(created.body.allTerminals).toBe(false);
    expect(created.body.recipients).toEqual([{ userId: recipient.id, displayName: 'Петров П. П.', isActive: true }]);
    expect(created.body.devices).toEqual([{ deviceId: door.id, name: door.name }]);
    expect(created.body.territories).toEqual([{ territoryId: zone.id, name: zone.name }]);
    expect(created.body.terminalCount).toBeGreaterThanOrEqual(1);

    const list = await admin.get<IntercomNumberView[]>('/intercom/numbers');
    expect(list.status).toBe(200);
    expect(list.body.map((item) => item.id)).toContain(created.body.id);

    const updated = await admin.put<IntercomNumberView>(`/intercom/numbers/${created.body.id}`, {
      ...payload({ number: '5', recipientIds: [recipient.id], allTerminals: true, canOpenDoor: false }),
    });
    expect(updated.status).toBe(200);
    expect(updated.body.canOpenDoor).toBe(false);
    expect(updated.body.allTerminals).toBe(true);
    expect(updated.body.devices).toEqual([]);
    expect(updated.body.territories).toEqual([]);

    const same = await admin.put<IntercomNumberView>(`/intercom/numbers/${created.body.id}`, {
      number: '5',
      name: 'Начальник производства',
      canOpenDoor: false,
      allTerminals: true,
      recipientIds: [recipient.id],
    });
    expect(same.status).toBe(200);
    const updatedEvents = await e2e.prisma.event.count({
      where: { type: 'intercom.numberUpdated', entityId: created.body.id },
    });
    expect(updatedEvents).toBe(1);

    const removed = await admin.delete(`/intercom/numbers/${created.body.id}`);
    expect(removed.status).toBe(204);
    const left = await admin.get<IntercomNumberView[]>('/intercom/numbers');
    expect(left.body.map((item) => item.id)).not.toContain(created.body.id);
  });

  it('занятый номер — 409 `numberTaken` с id', async () => {
    const recipient = await user('Сидоров');
    const first = await admin.post<IntercomNumberView>('/intercom/numbers', payload({ number: '8', recipientIds: [recipient.id] }));
    expect(first.status).toBe(201);

    const conflict = await admin.post<ErrorResponse>('/intercom/numbers', payload({ number: '8', name: 'Другой', recipientIds: [recipient.id] }));
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('intercom.numberTaken');
    expect(conflict.body.params?.numberId).toBe(first.body.id);
    expect(conflict.body.params?.name).toBe('Начальник производства');
    expect(conflict.body.message).toContain('8');
  });

  it('аудит в той же транзакции', async () => {
    const recipient = await user('Журнал');
    const before = await e2e.prisma.event.count({ where: { type: 'intercom.numberCreated' } });
    const created = await admin.post<IntercomNumberView>('/intercom/numbers', payload({ number: '9', recipientIds: [recipient.id] }));
    expect(created.status).toBe(201);

    const event = await e2e.prisma.event.findFirst({
      where: { type: 'intercom.numberCreated', entityId: created.body.id },
    });
    expect(event?.entityType).toBe('intercomNumber');
    expect(event?.summary).toContain('9');
    expect(event?.actorUserId).toBeTruthy();
    const outbox = await e2e.prisma.eventOutbox.findFirst({
      where: { eventId: event!.id, occurredAt: event!.occurredAt },
    });
    expect(outbox).not.toBeNull();

    const conflict = await admin.post<ErrorResponse>('/intercom/numbers', payload({ number: '9', recipientIds: [recipient.id] }));
    expect(conflict.status).toBe(409);
    expect(await e2e.prisma.event.count({ where: { type: 'intercom.numberCreated' } })).toBe(before + 1);
    expect(await e2e.prisma.intercomNumber.count({ where: { number: '9' } })).toBe(1);
  });

  it('GET /users/:id/intercom-numbers', async () => {
    const recipient = await user('Карточка');
    const other = await user('Не адресат');
    const created = await admin.post<IntercomNumberView>(
      '/intercom/numbers',
      payload({ number: '11', name: 'Пост', canOpenDoor: false, recipientIds: [recipient.id] }),
    );
    expect(created.status).toBe(201);

    const viewer = await e2e.operator(['users.view']);
    const own = await viewer.get<UserIntercomNumber[]>(`/users/${recipient.id}/intercom-numbers`);
    expect(own.status).toBe(200);
    expect(own.body).toEqual([{ id: created.body.id, number: '11', name: 'Пост', canOpenDoor: false }]);

    const none = await viewer.get<UserIntercomNumber[]>(`/users/${other.id}/intercom-numbers`);
    expect(none.status).toBe(200);
    expect(none.body).toEqual([]);

    const missing = await viewer.get<ErrorResponse>(`/users/${randomUUID()}/intercom-numbers`);
    expect(missing.status).toBe(404);

    const noRight = await e2e.operator(['intercom.manage']);
    // intercom.manage включает users.view — карточка открыта.
    const viaManage = await noRight.get<UserIntercomNumber[]>(`/users/${recipient.id}/intercom-numbers`);
    expect(viaManage.status).toBe(200);

    const stranger = await e2e.operator(['devices.view']);
    const denied = await stranger.get<ErrorResponse>(`/users/${recipient.id}/intercom-numbers`);
    expect(denied.status).toBe(403);
  });

  it('деактивированная учётная запись остаётся адресатом, удалённая уходит', async () => {
    const recipient = await user('Вернут');
    const created = await admin.post<IntercomNumberView>('/intercom/numbers', payload({ number: '12', recipientIds: [recipient.id] }));
    expect(created.status).toBe(201);

    const deactivated = await admin.patch(`/users/${recipient.id}`, { isActive: false });
    expect(deactivated.status).toBe(200);
    const after = await admin.get<IntercomNumberView[]>('/intercom/numbers');
    const row = after.body.find((item) => item.id === created.body.id);
    expect(row?.recipients).toEqual([{ userId: recipient.id, displayName: 'Вернут', isActive: false }]);

    const removed = await admin.delete(`/users/${recipient.id}`);
    expect(removed.status).toBe(204);
    const empty = await admin.get<IntercomNumberView[]>('/intercom/numbers');
    expect(empty.body.find((item) => item.id === created.body.id)?.recipients).toEqual([]);
  });

  it('удаление номера пишет, сколько привязок «Центра» сброшено', async () => {
    const recipient = await user('Центр');
    const door = await device(`Центр ${seq}`);
    const created = await admin.post<IntercomNumberView>('/intercom/numbers', payload({ number: '13', recipientIds: [recipient.id] }));
    expect(created.status).toBe(201);

    const global = await admin.put<IntercomSettingsView>('/intercom/settings', { centerNumberId: created.body.id });
    expect(global.status).toBe(200);
    expect(global.body.centerNumberId).toBe(created.body.id);

    const override = await admin.put(`/intercom/devices/${door.id}/center`, { centerNumberId: created.body.id, inherit: false });
    expect(override.status).toBe(204);

    const removed = await admin.delete(`/intercom/numbers/${created.body.id}`);
    expect(removed.status).toBe(204);
    const event = await e2e.prisma.event.findFirst({
      where: { type: 'intercom.numberDeleted', entityId: created.body.id },
    });
    expect(event?.summary).toContain('2');
    expect(event?.affectedCount).toBe(2);

    const settings = await admin.get<IntercomSettingsView>('/intercom/settings');
    expect(settings.body.centerNumberId).toBeNull();
    expect(settings.body.deviceOverrides).toContainEqual({ deviceId: door.id, centerNumberId: null });
  });

  it('кнопка «Центр»: общая, замена у терминала и возврат к общей', async () => {
    const recipient = await user('Маршрут');
    const door = await device(`Маршрут ${seq}`);
    const created = await admin.post<IntercomNumberView>('/intercom/numbers', payload({ number: '14', name: 'Охрана', recipientIds: [recipient.id] }));
    expect(created.status).toBe(201);

    const set = await admin.put<IntercomSettingsView>('/intercom/settings', { centerNumberId: created.body.id });
    expect(set.body.centerNumberId).toBe(created.body.id);
    const again = await admin.put<IntercomSettingsView>('/intercom/settings', { centerNumberId: created.body.id });
    expect(again.status).toBe(200);
    expect(await e2e.prisma.event.count({ where: { type: 'intercom.centerChanged', entityId: created.body.id } })).toBe(1);

    const own = await admin.put(`/intercom/devices/${door.id}/center`, { centerNumberId: null, inherit: false });
    expect(own.status).toBe(204);
    const listed = await admin.get<IntercomSettingsView>('/intercom/settings');
    expect(listed.body.deviceOverrides).toContainEqual({ deviceId: door.id, centerNumberId: null });

    const inherit = await admin.put(`/intercom/devices/${door.id}/center`, { centerNumberId: null, inherit: true });
    expect(inherit.status).toBe(204);
    const cleared = await admin.get<IntercomSettingsView>('/intercom/settings');
    expect(cleared.body.deviceOverrides.find((row) => row.deviceId === door.id)).toBeUndefined();

    const notTerminal = await e2e.prisma.device.create({ data: { name: `Контроллер ${seq}`, catalogModel: 'other.controller' } });
    const refused = await admin.put<ErrorResponse>(`/intercom/devices/${notTerminal.id}/center`, {
      centerNumberId: null,
      inherit: false,
    });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('intercom.deviceNotTerminal');
    expect(refused.body.params?.deviceId).toBe(notTerminal.id);

    const unknown = await admin.put<ErrorResponse>('/intercom/settings', { centerNumberId: randomUUID() });
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('intercom.numberNotFound');
  });

  it('нет адресата, не терминал и нет номера', async () => {
    const missingUser = await admin.post<ErrorResponse>('/intercom/numbers', payload({ number: '15', recipientIds: [randomUUID()] }));
    expect(missingUser.status).toBe(404);
    expect(missingUser.body.code).toBe('intercom.recipientNotFound');

    const controller = await e2e.prisma.device.create({ data: { name: `Не терминал ${seq}`, catalogModel: 'other.controller' } });
    const recipient = await user('Живой');
    const notTerminal = await admin.post<ErrorResponse>('/intercom/numbers', payload({
      number: '16',
      recipientIds: [recipient.id],
      allTerminals: false,
      deviceIds: [controller.id],
    }));
    expect(notTerminal.status).toBe(422);
    expect(notTerminal.body.code).toBe('intercom.deviceNotTerminal');

    const gone = await admin.put<ErrorResponse>(`/intercom/numbers/${randomUUID()}`, payload({ number: '17', recipientIds: [recipient.id] }));
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('intercom.numberNotFound');

    const hidden = await e2e.prisma.territory.create({ data: { name: `Скрытая ${seq}`, deletedAt: new Date() } });
    const hiddenZone = await admin.post<ErrorResponse>('/intercom/numbers', payload({
      number: '18',
      recipientIds: [recipient.id],
      allTerminals: false,
      territoryIds: [hidden.id],
    }));
    expect(hiddenZone.status).toBe(404);

    const missingDevice = await admin.post<ErrorResponse>('/intercom/numbers', payload({
      number: '19',
      recipientIds: [recipient.id],
      allTerminals: false,
      deviceIds: [randomUUID()],
    }));
    expect(missingDevice.status).toBe(404);

    const missingDoor = await admin.put<ErrorResponse>(`/intercom/devices/${randomUUID()}/center`, {
      centerNumberId: null,
      inherit: true,
    });
    expect(missingDoor.status).toBe(404);
  });
});
