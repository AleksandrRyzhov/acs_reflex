import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, ScheduleInterval } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface ScheduleDetailBody {
  id: string;
  name: string;
  description: string | null;
  intervals: ScheduleInterval[];
  accessGroupCount: number;
  createdAt: string;
  updatedAt: string;
}

describe('SchedulesController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('schedules');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();

    const res = await anon.get('/schedules');

    expect(res.status).toBe(401);
  });

  it('GET /schedules без schedules.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>('/schedules');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /schedules/:id без schedules.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.get<ErrorResponse>(`/schedules/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('POST /schedules без schedules.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.post<ErrorResponse>('/schedules', {
      name: 'Расписание 1',
      description: null,
      intervals: [],
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('PUT /schedules/:id без schedules.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.put<ErrorResponse>(`/schedules/${randomUUID()}`, {
      name: 'X',
      description: null,
      intervals: [],
    });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('DELETE /schedules/:id без schedules.manage — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);

    const res = await noPermissions.delete<ErrorResponse>(`/schedules/${randomUUID()}`);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /schedules с schedules.view — 200, а мутации — 403', async () => {
    const viewer = await e2e.operator(['schedules.view']);

    const list = await viewer.get('/schedules');
    expect(list.status).toBe(200);

    const create = await viewer.post<ErrorResponse>('/schedules', {
      name: 'Расписание-viewer',
      description: null,
      intervals: [],
    });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('permission.denied');
  });

  it('GET /schedules/not-a-uuid — 400 common.validation, а не 500', async () => {
    const viewer = await e2e.operator(['schedules.view']);

    const res = await viewer.get<ErrorResponse>('/schedules/not-a-uuid');

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('GET /schedules/:id с несуществующим uuid — 404 common.notFound', async () => {
    const viewer = await e2e.operator(['schedules.view']);

    const res = await viewer.get<ErrorResponse>(`/schedules/${randomUUID()}`);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('common.notFound');
  });

  it('интервал с startMinute >= endMinute отклоняется схемой — 400, а не 500', async () => {
    const manager = await e2e.operator(['schedules.manage']);

    const res = await manager.post<ErrorResponse>('/schedules', {
      name: `Некорректное-${Date.now()}`,
      description: null,
      intervals: [{ weekday: 1, startMinute: 600, endMinute: 600 }],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
  });

  it('пересекающиеся интервалы отклоняются схемой — 400, fieldErrors указывает на второй интервал', async () => {
    const manager = await e2e.operator(['schedules.manage']);

    const res = await manager.post<ErrorResponse>('/schedules', {
      name: `Пересечение-${Date.now()}`,
      description: null,
      intervals: [
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 600, endMinute: 840 },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('common.validation');
    expect(res.body.fieldErrors?.['intervals.1.startMinute']).toBeTruthy();
  });

  it('полный цикл с schedules.manage: POST -> PUT -> DELETE, тело ответа — ровно поля ScheduleDetail', async () => {
    const manager = await e2e.operator(['schedules.manage']);

    const created = await manager.post<ScheduleDetailBody>('/schedules', {
      name: `Расписание-${Date.now()}`,
      description: 'Описание',
      intervals: [{ weekday: 1, startMinute: 540, endMinute: 1080 }],
    });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual(
      ['id', 'name', 'description', 'intervals', 'accessGroupCount', 'createdAt', 'updatedAt'].sort(),
    );
    expect(created.body.intervals).toHaveLength(1);

    const newName = `Изменено-${Date.now()}`;
    const updated = await manager.put<ScheduleDetailBody>(`/schedules/${created.body.id}`, {
      name: newName,
      description: null,
      intervals: [],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe(newName);
    expect(updated.body.intervals).toHaveLength(0);

    const removed = await manager.delete(`/schedules/${created.body.id}`);
    expect(removed.status).toBe(204);

    const afterDelete = await manager.get<ErrorResponse>(`/schedules/${created.body.id}`);
    expect(afterDelete.status).toBe(404);
  });
});
