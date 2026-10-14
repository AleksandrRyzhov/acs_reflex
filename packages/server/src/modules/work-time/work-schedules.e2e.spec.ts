import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, WorkScheduleItem } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';

const workday = (dayIndex: number, startMinute = 540, durationMinutes = 540, breakMinutes = 60) => ({
  dayIndex,
  isWorking: true,
  startMinute,
  durationMinutes,
  breakMinutes,
});
const dayOff = (dayIndex: number) => ({
  dayIndex,
  isWorking: false,
  startMinute: null,
  durationMinutes: null,
  breakMinutes: 0,
});

const fiveDay = (name: string) => ({
  name,
  kind: 'weekly',
  cycleLength: null,
  cycleAnchor: null,
  lateToleranceMinutes: 5,
  earlyToleranceMinutes: 10,
  calculation: 'firstLast',
  respectHolidays: true,
  days: [workday(1), workday(2), workday(3), workday(4), workday(5), dayOff(6), dayOff(7)],
});

const twoByTwo = (name: string) => ({
  ...fiveDay(name),
  kind: 'cycle',
  cycleLength: 4,
  cycleAnchor: '2026-10-01',
  calculation: 'intervals',
  respectHolidays: false,
  days: [workday(1, 480, 720, 0), workday(2, 1200, 720, 30), dayOff(3), dayOff(4)],
});

/** Справочник графиков работы — `/work-schedules` (шаг 148, ADR-0031, п. 1). */
describe('Графики работы — /work-schedules (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;

  beforeAll(async () => {
    e2e = await createE2eApp('work-schedules');
    manager = await e2e.operator(['workTime.manage']);
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('без права — 403 на изменение, 200 на чтение с workTime.view', async () => {
    const viewer = await e2e.operator(['workTime.view']);
    const nobody = await e2e.operator([]);
    const created = await manager.post<WorkScheduleItem>('/work-schedules', fiveDay('Права'));
    const path = `/work-schedules/${created.body.id}`;

    expect((await viewer.get('/work-schedules')).status).toBe(200);
    expect((await viewer.get(path)).status).toBe(200);
    expect((await nobody.get<ErrorResponse>('/work-schedules')).status).toBe(403);

    const denied = [
      await viewer.post<ErrorResponse>('/work-schedules', fiveDay('Чужой')),
      await viewer.put<ErrorResponse>(path, fiveDay('Права 2')),
      await viewer.delete<ErrorResponse>(path),
    ];
    for (const response of denied) {
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('permission.denied');
    }
  });

  it('создание и чтение с днями', async () => {
    const created = await manager.post<WorkScheduleItem>('/work-schedules', twoByTwo('  Охрана 2/2  '));

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Охрана 2/2',
      kind: 'cycle',
      cycleLength: 4,
      cycleAnchor: '2026-10-01',
      lateToleranceMinutes: 5,
      earlyToleranceMinutes: 10,
      calculation: 'intervals',
      respectHolidays: false,
      days: twoByTwo('').days,
    });

    const one = await manager.get<WorkScheduleItem>(`/work-schedules/${created.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(created.body);

    const list = await manager.get<WorkScheduleItem[]>('/work-schedules');
    expect(list.body.find((item) => item.id === created.body.id)?.days).toHaveLength(4);

    expect((await manager.get(`/work-schedules/${randomUUID()}`)).status).toBe(404);

    const invalid = await manager.post<ErrorResponse>('/work-schedules', {
      ...fiveDay('Неполный'),
      days: [workday(1)],
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.fieldErrors).toHaveProperty('days');
  });

  it('PUT заменяет дни целиком', async () => {
    const created = await manager.post<WorkScheduleItem>('/work-schedules', twoByTwo('Замена'));

    const updated = await manager.put<WorkScheduleItem>(`/work-schedules/${created.body.id}`, fiveDay('Замена'));

    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ kind: 'weekly', cycleLength: null, cycleAnchor: null });
    expect(updated.body.days).toEqual(fiveDay('').days);
    const rows = await e2e.prisma.workScheduleDay.findMany({
      where: { workScheduleId: created.body.id },
      orderBy: { dayIndex: 'asc' },
    });
    expect(rows.map((row) => row.dayIndex)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    expect((await manager.delete(`/work-schedules/${created.body.id}`)).status).toBe(204);
    expect(await e2e.prisma.workScheduleDay.count({ where: { workScheduleId: created.body.id } })).toBe(0);
    expect((await manager.delete(`/work-schedules/${created.body.id}`)).status).toBe(404);
  });

  it('имя занято — 409', async () => {
    await manager.post('/work-schedules', fiveDay('Пятидневка'));
    const other = await manager.post<WorkScheduleItem>('/work-schedules', fiveDay('Шестидневка'));

    const taken = await manager.post<ErrorResponse>('/work-schedules', twoByTwo('Пятидневка'));
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('workSchedule.nameTaken');
    expect(taken.body.fieldErrors?.name).toBe(taken.body.message);

    const rename = await manager.put<ErrorResponse>(`/work-schedules/${other.body.id}`, fiveDay('Пятидневка'));
    expect(rename.status).toBe(409);
    expect(rename.body.code).toBe('workSchedule.nameTaken');
  });

  it('аудит записан', async () => {
    const created = await manager.post<WorkScheduleItem>('/work-schedules', fiveDay('Аудит'));
    const path = `/work-schedules/${created.body.id}`;
    await manager.put(path, fiveDay('Аудит'));
    await manager.put(path, { ...fiveDay('Аудит'), lateToleranceMinutes: 15 });
    await manager.delete(path);

    const audit = await e2e.prisma.event.findMany({
      where: { entityType: 'workSchedule', entityId: created.body.id },
      orderBy: { id: 'asc' },
    });
    // Сохранение без изменений события не пишет.
    expect(audit.map((event) => [event.type, event.summary])).toEqual([
      ['workSchedule.created', 'Создан график работы «Аудит»'],
      ['workSchedule.updated', 'Изменён график работы «Аудит»'],
      ['workSchedule.deleted', 'Удалён график работы «Аудит»'],
    ]);
  });
});
