import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  addDays,
  dateOnlyToDots,
  firstOpenAssignmentDate,
  localDateString,
  type AuditJournalEntry,
  type ErrorResponse,
  type JournalPage,
  type WorkScheduleAssignments,
  type WorkScheduleItem,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';

const workday = (dayIndex: number) => ({ dayIndex, isWorking: true, startMinute: 540, durationMinutes: 540, breakMinutes: 60 });
const dayOff = (dayIndex: number) => ({ dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 });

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

/** Назначение графиков подразделениям и сотрудникам с даты (шаг 150, ADR-0031, п. 4). */
describe('Назначение графиков — /departments/:id/work-schedules, /personas/:id/work-schedules (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;
  let accessGroupId: string;
  // «Сегодня» — местная дата, как у сервера: тест и приложение в одном процессе.
  const today = localDateString(new Date());
  const firstOfMonth = firstOpenAssignmentDate(today);
  const tomorrow = addDays(today, 1);

  async function schedule(name: string): Promise<WorkScheduleItem> {
    return (await manager.post<WorkScheduleItem>('/work-schedules', fiveDay(name))).body;
  }

  async function department(name: string, parentId: string | null = null): Promise<string> {
    return (await e2e.prisma.department.create({ data: { name, parentId, depth: parentId ? 1 : 0 } })).id;
  }

  async function persona(lastName: string, departmentId: string): Promise<string> {
    const created = await e2e.prisma.persona.create({
      data: { lastName, firstName: 'Иван', searchName: `${lastName.toLowerCase()} иван`, departmentId, accessGroupId },
    });
    return created.id;
  }

  beforeAll(async () => {
    e2e = await createE2eApp('work-schedule-assignments');
    manager = await e2e.operator(['workTime.manage', 'journal.view']);
    const { _max } = await e2e.prisma.accessGroup.aggregate({ _max: { slot: true } });
    accessGroupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Графики', slot: (_max.slot ?? 0) + 1 } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('права', async () => {
    const fiveDays = await schedule('Права');
    const departmentId = await department('Права');
    const personaId = await persona('Правов', departmentId);
    const viewer = await e2e.operator(['workTime.view']);
    const nobody = await e2e.operator([]);

    const saved = await manager.put<WorkScheduleAssignments>(`/departments/${departmentId}/work-schedules`, {
      validFrom: tomorrow,
      workScheduleId: fiveDays.id,
    });
    expect(saved.status).toBe(200);

    for (const path of [`/departments/${departmentId}/work-schedules`, `/personas/${personaId}/work-schedules`]) {
      expect((await viewer.get(path)).status).toBe(200);
      expect((await nobody.get<ErrorResponse>(path)).status).toBe(403);
    }

    const denied = [
      await viewer.put<ErrorResponse>(`/departments/${departmentId}/work-schedules`, {
        validFrom: tomorrow,
        workScheduleId: fiveDays.id,
      }),
      await viewer.delete<ErrorResponse>(`/departments/${departmentId}/work-schedules/${tomorrow}`),
      await viewer.put<ErrorResponse>(`/personas/${personaId}/work-schedules`, { validFrom: tomorrow, workScheduleId: null }),
      await viewer.delete<ErrorResponse>(`/personas/${personaId}/work-schedules/${tomorrow}`),
    ];
    for (const response of denied) {
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('permission.denied');
    }
  });

  it('закрытый месяц — 400 с fieldErrors.validFrom', async () => {
    const fiveDays = await schedule('Закрытый');
    const departmentId = await department('Закрытый');
    const personaId = await persona('Закрытов', departmentId);
    const lastOfPreviousMonth = addDays(firstOfMonth, -1);

    for (const [path, workScheduleId] of [
      [`/departments/${departmentId}/work-schedules`, fiveDays.id],
      [`/personas/${personaId}/work-schedules`, null],
    ] as const) {
      const response = await manager.put<ErrorResponse>(path, { validFrom: lastOfPreviousMonth, workScheduleId });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('workScheduleAssignment.closedMonth');
      expect(response.body.params).toMatchObject({ minDate: dateOnlyToDots(firstOfMonth) });
      expect(response.body.fieldErrors?.validFrom).toContain(dateOnlyToDots(firstOfMonth));
    }
    expect(await e2e.prisma.departmentWorkSchedule.count({ where: { departmentId } })).toBe(0);
  });

  it('1-е число текущего месяца — можно', async () => {
    const fiveDays = await schedule('Первое число');
    const departmentId = await department('Первое число');
    const personaId = await persona('Первов', departmentId);

    const department_ = await manager.put<WorkScheduleAssignments>(`/departments/${departmentId}/work-schedules`, {
      validFrom: firstOfMonth,
      workScheduleId: fiveDays.id,
    });
    expect(department_.status).toBe(200);
    expect(department_.body.history).toEqual([
      { validFrom: firstOfMonth, workScheduleId: fiveDays.id, workScheduleName: 'Первое число' },
    ]);

    const persona_ = await manager.put<WorkScheduleAssignments>(`/personas/${personaId}/work-schedules`, {
      validFrom: firstOfMonth,
      workScheduleId: fiveDays.id,
    });
    expect(persona_.status).toBe(200);

    // Та же дата — замена строки, а не вторая строка.
    const replaced = await manager.put<WorkScheduleAssignments>(`/personas/${personaId}/work-schedules`, {
      validFrom: firstOfMonth,
      workScheduleId: null,
    });
    expect(replaced.body.history).toEqual([{ validFrom: firstOfMonth, workScheduleId: null, workScheduleName: null }]);
  });

  it('удаление будущей строки — можно, действующей — 409', async () => {
    const fiveDays = await schedule('Удаление');
    const departmentId = await department('Удаление');
    const personaId = await persona('Удалёнов', departmentId);
    const base = `/personas/${personaId}/work-schedules`;

    await manager.put(base, { validFrom: today, workScheduleId: fiveDays.id });
    await manager.put(base, { validFrom: tomorrow, workScheduleId: null });

    const active = await manager.delete<ErrorResponse>(`${base}/${today}`);
    expect(active.status).toBe(409);
    expect(active.body.code).toBe('workScheduleAssignment.alreadyActive');
    expect(active.body.params).toMatchObject({ validFrom: dateOnlyToDots(today) });

    const pending = await manager.delete<WorkScheduleAssignments>(`${base}/${tomorrow}`);
    expect(pending.status).toBe(200);
    expect(pending.body.history.map((row) => row.validFrom)).toEqual([today]);

    // Строки нет — 404; у подразделения — то же правило.
    expect((await manager.delete(`${base}/${tomorrow}`)).status).toBe(404);
    const departmentBase = `/departments/${departmentId}/work-schedules`;
    await manager.put(departmentBase, { validFrom: firstOfMonth, workScheduleId: fiveDays.id });
    await manager.put(departmentBase, { validFrom: tomorrow, workScheduleId: fiveDays.id });
    expect((await manager.delete(`${departmentBase}/${firstOfMonth}`)).status).toBe(409);
    expect((await manager.delete(`${departmentBase}/${tomorrow}`)).status).toBe(200);
  });

  it('effective с источником', async () => {
    const office = await schedule('Офис');
    const guard = await schedule('Охрана');
    const rootId = await department('Компания');
    const warehouseId = await department('Склад', rootId);
    const personaId = await persona('Действующий', warehouseId);

    // Ничего не назначено — без графика.
    const none = await manager.get<WorkScheduleAssignments>(`/personas/${personaId}/work-schedules`);
    expect(none.body).toEqual({ history: [], effective: { workScheduleId: null, name: null, source: 'none' } });

    // У корня — действует у вложенного и у сотрудника «по подразделению «Компания»».
    await manager.put(`/departments/${rootId}/work-schedules`, { validFrom: firstOfMonth, workScheduleId: office.id });
    const inherited = await manager.get<WorkScheduleAssignments>(`/personas/${personaId}/work-schedules`);
    expect(inherited.body.effective).toEqual({
      workScheduleId: office.id,
      name: 'Офис',
      source: 'department',
      departmentId: rootId,
      departmentName: 'Компания',
    });
    const nested = await manager.get<WorkScheduleAssignments>(`/departments/${warehouseId}/work-schedules`);
    expect(nested.body).toMatchObject({ history: [], effective: { source: 'department', departmentName: 'Компания' } });

    // Личный с сегодня — сотрудник; будущий личный ещё не действует.
    await manager.put(`/personas/${personaId}/work-schedules`, { validFrom: today, workScheduleId: guard.id });
    const own = await manager.put<WorkScheduleAssignments>(`/personas/${personaId}/work-schedules`, {
      validFrom: tomorrow,
      workScheduleId: null,
    });
    expect(own.body.effective).toEqual({ workScheduleId: guard.id, name: 'Охрана', source: 'persona' });
    expect(own.body.history.map((row) => row.validFrom)).toEqual([tomorrow, today]);

    // Журнал: с сотрудником и с подразделением, ФИО — в именительном.
    const journal = await manager.get<JournalPage>('/events', { personas: personaId });
    const entries = journal.body.items as AuditJournalEntry[];
    expect(entries.map((entry) => entry.summary)).toEqual([
      `Действующий Иван: с ${dateOnlyToDots(tomorrow)} — как у подразделения`,
      `Действующий Иван: с ${dateOnlyToDots(today)} — график «Охрана»`,
    ]);
    const departmentEvent = await e2e.prisma.event.findFirst({
      where: { type: 'workScheduleAssignment.saved', departmentId: rootId },
    });
    expect(departmentEvent?.summary).toBe(`подразделение «Компания»: с ${dateOnlyToDots(firstOfMonth)} — график «Офис»`);
  });

  it('мягко удалённый сотрудник — 404', async () => {
    const departmentId = await department('Удалённые');
    const personaId = await persona('Уволенов', departmentId);
    await e2e.prisma.persona.update({ where: { id: personaId }, data: { deletedAt: new Date() } });

    const base = `/personas/${personaId}/work-schedules`;
    for (const response of [
      await manager.get<ErrorResponse>(base),
      await manager.put<ErrorResponse>(base, { validFrom: tomorrow, workScheduleId: null }),
      await manager.delete<ErrorResponse>(`${base}/${tomorrow}`),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body.code).toBe('persona.notFound');
    }
  });

  it('несуществующий график — 422 с fieldErrors.workScheduleId', async () => {
    const departmentId = await department('Без графика');
    const response = await manager.put<ErrorResponse>(`/departments/${departmentId}/work-schedules`, {
      validFrom: tomorrow,
      workScheduleId: '00000000-0000-4000-8000-000000000000',
    });
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('workScheduleAssignment.scheduleNotFound');
    expect(response.body.fieldErrors?.workScheduleId).toBeDefined();
  });

  it('удаление используемого графика — 409 workSchedule.inUse со счётчиками', async () => {
    const used = await schedule('Используемый');
    const first = await department('Цех 1');
    const second = await department('Цех 2');
    const personaId = await persona('Назначенов', first);

    await manager.put(`/departments/${first}/work-schedules`, { validFrom: firstOfMonth, workScheduleId: used.id });
    // Две строки одного подразделения — одно подразделение в счётчике.
    await manager.put(`/departments/${first}/work-schedules`, { validFrom: tomorrow, workScheduleId: used.id });
    await manager.put(`/departments/${second}/work-schedules`, { validFrom: tomorrow, workScheduleId: used.id });
    await manager.put(`/personas/${personaId}/work-schedules`, { validFrom: tomorrow, workScheduleId: used.id });

    const response = await manager.delete<ErrorResponse>(`/work-schedules/${used.id}`);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('workSchedule.inUse');
    expect(response.body.params).toMatchObject({ workScheduleId: used.id, name: 'Используемый', departments: 2, personas: 1 });
    expect(await e2e.prisma.workSchedule.count({ where: { id: used.id } })).toBe(1);

    // Свободный — удаляется как раньше.
    const free = await schedule('Свободный');
    expect((await manager.delete(`/work-schedules/${free.id}`)).status).toBe(204);
  });
});
