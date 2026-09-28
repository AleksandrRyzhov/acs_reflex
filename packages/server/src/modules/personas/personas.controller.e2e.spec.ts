import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaDetail, PersonaReference } from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';

interface DepartmentBody {
  id: string;
  name: string;
}

interface AccessGroupBody {
  id: string;
  name: string;
}

interface PositionBody {
  id: string;
  name: string;
}

describe('PersonasController (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('personas');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function createDepartment(name: string): Promise<DepartmentBody> {
    const res = await e2e.superadmin().post<DepartmentBody>('/departments', { name, parentId: null });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function createAccessGroup(name: string): Promise<AccessGroupBody> {
    const res = await e2e.superadmin().post<AccessGroupBody>('/access-groups', { name, description: null, items: [] });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function createPosition(name: string): Promise<PositionBody> {
    const res = await e2e.superadmin().post<PositionBody>('/positions', { name });
    expect(res.status).toBe(201);
    return res.body;
  }

  // Схема БД общая на весь файл (один createE2eApp в beforeAll) — отчество
  // по умолчанию должно быть уникально для каждого теста, иначе тесты
  // сталкиваются друг с другом как «однофамильцы» (persona.fioExists).
  // В отчество (а не в фамилию/имя) — там же самый широкий алфавит
  // символов, но цифры регулярка не пропускает нигде, поэтому кодируем
  // номер русскими буквами через код символа.
  let personaCounter = 0;

  function uniqueMiddleName(): string {
    personaCounter += 1;
    return `Иванович${'А'.repeat(personaCounter)}`;
  }

  function personaPayload(overrides: Record<string, unknown> = {}) {
    return {
      lastName: 'Иванов',
      firstName: 'Иван',
      middleName: uniqueMiddleName(),
      personnelNumber: null,
      positionId: null,
      phone: null,
      note: null,
      validFrom: null,
      validUntil: null,
      ...overrides,
    };
  }

  it('без сессии любой эндпоинт — 401', async () => {
    const anon = e2e.anonymous();
    const res = await anon.get('/personas/reference');
    expect(res.status).toBe(401);
  });

  it('GET /personas/reference без personas.view — 403 permission.denied', async () => {
    const noPermissions = await e2e.operator([]);
    const res = await noPermissions.get<ErrorResponse>('/personas/reference');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('permission.denied');
  });

  it('GET /personas/department-counts без personas.view — 403', async () => {
    const noPermissions = await e2e.operator([]);
    const res = await noPermissions.get<ErrorResponse>('/personas/department-counts');
    expect(res.status).toBe(403);
  });

  it('GET /personas/:id без personas.view — 403', async () => {
    const noPermissions = await e2e.operator([]);
    const res = await noPermissions.get<ErrorResponse>(`/personas/${randomUUID()}`);
    expect(res.status).toBe(403);
  });

  it('POST /personas без personas.create — 403', async () => {
    const noPermissions = await e2e.operator([]);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const res = await noPermissions.post<ErrorResponse>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
    );
    expect(res.status).toBe(403);
  });

  it('невалидный id в пути — 400', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<ErrorResponse>('/personas/not-a-uuid');
    expect(res.status).toBe(400);
  });

  it('/personas/reference доступен с одним personas.view, без прав на справочники', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<PersonaReference>('/personas/reference');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.departments)).toBe(true);
    expect(Array.isArray(res.body.positions)).toBe(true);
    expect(Array.isArray(res.body.accessGroups)).toBe(true);
  });

  it('создание: сотрудник появился, событие persona.created содержит personaId и fio', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const res = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id, middleName: 'Иванович' }),
    );

    expect(res.status).toBe(201);
    expect(res.body.fio).toBe('Иванов Иван Иванович');

    const event = await e2e.prisma.event.findFirst({
      where: { type: 'persona.created', personaId: res.body.id },
    });
    expect(event).not.toBeNull();
    expect(event?.personaNameSnapshot).toBe('Иванов Иван Иванович');
  });

  it('однофамилец — предупреждение, а не запрет', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const base = personaPayload({
      departmentId: department.id,
      accessGroupId: accessGroup.id,
      lastName: 'Петров',
      firstName: 'Пётр',
      middleName: null,
    });

    const first = await manager.post<PersonaDetail>('/personas', base);
    expect(first.status).toBe(201);

    const withoutConfirm = await manager.post<ErrorResponse>('/personas', base);
    expect(withoutConfirm.status).toBe(409);
    expect(withoutConfirm.body.code).toBe('persona.fioExists');
    expect(withoutConfirm.body.confirmable).toBe(true);
    expect(withoutConfirm.body.params?.personaId).toBe(first.body.id);

    const withConfirm = await manager.post<PersonaDetail>('/personas', { ...base, confirmDuplicateFio: true });
    expect(withConfirm.status).toBe(201);
    expect(withConfirm.body.id).not.toBe(first.body.id);
  });

  it('проверка однофамильцев не видит удалённых', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view', 'personas.delete']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const base = personaPayload({
      departmentId: department.id,
      accessGroupId: accessGroup.id,
      lastName: 'Сидоров',
      firstName: 'Семён',
      middleName: null,
    });

    const first = await manager.post<PersonaDetail>('/personas', base);
    expect(first.status).toBe(201);

    const deleted = await manager.delete(`/personas/${first.body.id}`);
    expect(deleted.status).toBe(204);

    const second = await manager.post<PersonaDetail>('/personas', base);
    expect(second.status).toBe(201);
  });

  it('проверка однофамильцев не зависит от регистра и ё', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const first = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Фёдоров',
        firstName: 'Фёдор',
        middleName: null,
      }),
    );
    expect(first.status).toBe(201);

    const second = await manager.post<ErrorResponse>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'ФЕДОРОВ',
        firstName: 'ФЕДОР',
        middleName: null,
      }),
    );
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('persona.fioExists');
  });

  it('persona.personnelNumberTaken с params.personaId владельца и fieldErrors', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const personnelNumber = `PN-${Date.now()}`;

    const first = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Кузнецов',
        firstName: 'Кузьма',
        middleName: null,
        personnelNumber,
      }),
    );
    expect(first.status).toBe(201);

    const second = await manager.post<ErrorResponse>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Николаев',
        firstName: 'Николай',
        middleName: null,
        personnelNumber,
      }),
    );
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('persona.personnelNumberTaken');
    expect(second.body.params?.personaId).toBe(first.body.id);
    expect(second.body.fieldErrors?.personnelNumber).toBeDefined();
  });

  it('persona.referenceNotFound с fieldErrors.departmentId для несуществующего подразделения', async () => {
    const manager = await e2e.operator(['personas.create']);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const res = await manager.post<ErrorResponse>(
      '/personas',
      personaPayload({ departmentId: randomUUID(), accessGroupId: accessGroup.id }),
    );

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('persona.referenceNotFound');
    expect(res.body.fieldErrors?.departmentId).toBeDefined();
  });

  it('удалённый сотрудник не читается: GET/:id — 404, в БД deletedAt заполнен', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view', 'personas.delete']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const created = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
    );
    expect(created.status).toBe(201);

    const deleted = await manager.delete(`/personas/${created.body.id}`);
    expect(deleted.status).toBe(204);

    const secondDelete = await manager.delete(`/personas/${created.body.id}`);
    expect(secondDelete.status).toBe(404);

    const getRes = await manager.get<ErrorResponse>(`/personas/${created.body.id}`);
    expect(getRes.status).toBe(404);

    const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.deletedAt).not.toBeNull();
  });

  it('срок доступа сохраняется как есть; пустые строки → null', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.update', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const created = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        validFrom: '2026-01-15',
        validUntil: '2026-12-31',
      }),
    );
    expect(created.status).toBe(201);

    const fetched = await manager.get<PersonaDetail>(`/personas/${created.body.id}`);
    expect(fetched.body.validFrom).toBe('2026-01-15');
    expect(fetched.body.validUntil).toBe('2026-12-31');

    const cleared = await manager.put<PersonaDetail>(
      `/personas/${created.body.id}`,
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id, validFrom: '', validUntil: '' }),
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body.validFrom).toBeNull();
    expect(cleared.body.validUntil).toBeNull();
  });

  it('окончание срока раньше начала — 400 с fieldErrors.validUntil', async () => {
    const manager = await e2e.operator(['personas.create']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const res = await manager.post<ErrorResponse>(
      '/personas',
      personaPayload({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        validFrom: '2026-12-31',
        validUntil: '2026-01-01',
      }),
    );

    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.validUntil).toBeDefined();
  });

  it('дата вне 2000-01-01…2037-12-31 — 400 с fieldErrors на своём поле', async () => {
    const manager = await e2e.operator(['personas.create']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const res = await manager.post<ErrorResponse>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id, validFrom: '1999-12-31' }),
    );

    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.validFrom).toBeDefined();
  });

  it('изменение одного только срока записывает persona.updated', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.update', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const created = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
    );

    const updated = await manager.put<PersonaDetail>(
      `/personas/${created.body.id}`,
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id, validUntil: '2027-01-01' }),
    );
    expect(updated.status).toBe(200);
    expect(updated.body.validUntil).toBe('2027-01-01');

    const event = await e2e.prisma.event.findFirst({
      where: { type: 'persona.updated', personaId: created.body.id },
    });
    expect(event).not.toBeNull();
  });

  it('изменение без изменений не пишет событие persona.updated', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.update', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const payload = personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id });

    const created = await manager.post<PersonaDetail>('/personas', payload);
    const before = await e2e.prisma.event.count({ where: { type: 'persona.updated', personaId: created.body.id } });

    const updated = await manager.put<PersonaDetail>(`/personas/${created.body.id}`, payload);
    expect(updated.status).toBe(200);

    const after = await e2e.prisma.event.count({ where: { type: 'persona.updated', personaId: created.body.id } });
    expect(after).toBe(before);
  });

  it('department-counts не считает удалённых', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view', 'personas.delete']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);

    const created = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
    );

    const before = await manager.get<Record<string, number>>('/personas/department-counts');
    expect(before.body[department.id]).toBe(1);

    await manager.delete(`/personas/${created.body.id}`);

    const after = await manager.get<Record<string, number>>('/personas/department-counts');
    expect(after.body[department.id] ?? 0).toBe(0);
  });

  it('должность в форме — необязательна и попадает в детали', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const position = await createPosition(`Должность-${Date.now()}`);

    const created = await manager.post<PersonaDetail>(
      '/personas',
      personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id, positionId: position.id }),
    );

    expect(created.status).toBe(201);
    expect(created.body.position?.id).toBe(position.id);
  });

  it('номер в терминале выдаёт сервер: приходит в деталях, из тела не принимается и при изменении не меняется', async () => {
    const manager = await e2e.operator(['personas.create', 'personas.update', 'personas.view']);
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const refs = { departmentId: department.id, accessGroupId: accessGroup.id };

    const created = await manager.post<PersonaDetail>('/personas', personaPayload({ ...refs, terminalNo: 999_999 }));
    expect(created.status).toBe(201);
    expect(Number.isInteger(created.body.terminalNo)).toBe(true);
    expect(created.body.terminalNo).not.toBe(999_999);

    const updated = await manager.put<PersonaDetail>(
      `/personas/${created.body.id}`,
      personaPayload({ ...refs, lastName: 'Петров', terminalNo: 999_999 }),
    );
    expect(updated.status).toBe(200);
    expect(updated.body.terminalNo).toBe(created.body.terminalNo);

    const read = await manager.get<PersonaDetail>(`/personas/${created.body.id}`);
    expect(read.body.terminalNo).toBe(created.body.terminalNo);
  });
});
