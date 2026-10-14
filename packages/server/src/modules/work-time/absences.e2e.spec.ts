import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { AbsenceItem, AuditJournalEntry, ErrorResponse, JournalPage } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';

/** Отсутствия сотрудников — `/absences` (шаг 149, ADR-0031, п. 5). */
describe('Отсутствия — /absences (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;
  let departmentId: string;
  let accessGroupId: string;

  /** Новый сотрудник на каждый тест: пересечения одного не мешают другому. */
  async function persona(lastName: string): Promise<string> {
    const created = await e2e.prisma.persona.create({
      data: { lastName, firstName: 'Иван', searchName: `${lastName.toLowerCase()} иван`, departmentId, accessGroupId },
    });
    return created.id;
  }

  const absence = (personaId: string, dateFrom: string, dateTo: string, kind = 'vacation') => ({
    personaId,
    kind,
    dateFrom,
    dateTo,
  });

  beforeAll(async () => {
    e2e = await createE2eApp('absences');
    manager = await e2e.operator(['workTime.manage', 'journal.view']);
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    // Следующий свободный slot: приложение могло создать свои группы.
    const { _max } = await e2e.prisma.accessGroup.aggregate({ _max: { slot: true } });
    accessGroupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Отсутствия', slot: (_max.slot ?? 0) + 1 } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('права', async () => {
    const personaId = await persona('Правов');
    const viewer = await e2e.operator(['workTime.view']);
    const nobody = await e2e.operator([]);
    const created = await manager.post<AbsenceItem>('/absences', absence(personaId, '2026-11-01', '2026-11-14'));
    expect(created.status).toBe(201);

    const listed = await viewer.get<AbsenceItem[]>('/absences', { from: '2026-11-01', to: '2026-11-30', personas: personaId });
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      expect.objectContaining({
        personaId,
        fio: 'Правов Иван',
        personaDeleted: false,
        departmentId,
        departmentName: 'Цех',
        kind: 'vacation',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-14',
        note: null,
      }),
    ]);
    expect((await nobody.get<ErrorResponse>('/absences', { from: '2026-11-01', to: '2026-11-30' })).status).toBe(403);

    const denied = [
      await viewer.post<ErrorResponse>('/absences', absence(personaId, '2026-12-01', '2026-12-02')),
      await viewer.put<ErrorResponse>(`/absences/${created.body.id}`, absence(personaId, '2026-11-01', '2026-11-15')),
      await viewer.delete<ErrorResponse>(`/absences/${created.body.id}`),
    ];
    for (const response of denied) {
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('permission.denied');
    }

    // Период списка — не длиннее 366 дней.
    expect((await viewer.get<ErrorResponse>('/absences', { from: '2026-01-01', to: '2027-01-02' })).status).toBe(400);
  });

  it('пересечение — 409 absence.overlaps', async () => {
    const personaId = await persona('Пересеченский');
    const first = await manager.post<AbsenceItem>('/absences', absence(personaId, '2026-11-01', '2026-11-14'));

    const overlap = await manager.post<ErrorResponse>('/absences', absence(personaId, '2026-11-10', '2026-11-20', 'sick'));
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe('absence.overlaps');
    expect(overlap.body.params).toMatchObject({
      absenceId: first.body.id,
      personaId,
      dateFrom: '01.11.2026',
      dateTo: '14.11.2026',
    });
    expect(overlap.body.message).toContain('01.11.2026–14.11.2026');

    // Внутри и вокруг — тоже пересечение; у другого сотрудника те же даты — можно.
    expect((await manager.post('/absences', absence(personaId, '2026-11-05', '2026-11-06'))).status).toBe(409);
    expect((await manager.post('/absences', absence(personaId, '2026-10-01', '2026-12-31'))).status).toBe(409);
    expect((await manager.post('/absences', absence(await persona('Соседов'), '2026-11-10', '2026-11-20'))).status).toBe(201);
  });

  it('стык (одно кончается 10-го, другое с 11-го) — можно', async () => {
    const personaId = await persona('Стыков');
    expect((await manager.post('/absences', absence(personaId, '2026-11-01', '2026-11-10'))).status).toBe(201);
    expect((await manager.post('/absences', absence(personaId, '2026-11-11', '2026-11-20', 'sick'))).status).toBe(201);
    // Начало в последний день другого — уже пересечение: даты включительно.
    expect((await manager.post('/absences', absence(personaId, '2026-11-20', '2026-11-21'))).status).toBe(409);
  });

  it('изменение не пересекается само с собой', async () => {
    const personaId = await persona('Изменёнов');
    const created = await manager.post<AbsenceItem>('/absences', absence(personaId, '2026-11-01', '2026-11-10'));
    await manager.post('/absences', absence(personaId, '2026-11-20', '2026-11-25', 'dayOff'));

    const extended = await manager.put<AbsenceItem>(`/absences/${created.body.id}`, {
      ...absence(personaId, '2026-11-03', '2026-11-15', 'businessTrip'),
      note: '  Командировка в Казань  ',
    });
    expect(extended.status).toBe(200);
    expect(extended.body).toMatchObject({
      id: created.body.id,
      kind: 'businessTrip',
      dateFrom: '2026-11-03',
      dateTo: '2026-11-15',
      note: 'Командировка в Казань',
    });

    // До соседнего — уже пересечение, и не с собой.
    const clash = await manager.put<ErrorResponse>(`/absences/${created.body.id}`, absence(personaId, '2026-11-03', '2026-11-21'));
    expect(clash.status).toBe(409);
    expect(clash.body.params?.absenceId).not.toBe(created.body.id);

    // Сменить сотрудника нельзя.
    const moved = await manager.put<ErrorResponse>(
      `/absences/${created.body.id}`,
      absence(await persona('Чужов'), '2026-11-03', '2026-11-15'),
    );
    expect(moved.status).toBe(400);
    expect(moved.body.code).toBe('absence.personaChanged');
  });

  it('параллельные POST на пересекающиеся даты — один успех, один 409', async () => {
    const personaId = await persona('Гонкин');

    const responses = await Promise.all([
      manager.post<ErrorResponse>('/absences', absence(personaId, '2026-11-01', '2026-11-10')),
      manager.post<ErrorResponse>('/absences', absence(personaId, '2026-11-05', '2026-11-15', 'sick')),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(responses.find((response) => response.status === 409)!.body.code).toBe('absence.overlaps');
    expect(await e2e.prisma.absence.count({ where: { personaId } })).toBe(1);
  });

  it('удалённому сотруднику — 404', async () => {
    const personaId = await persona('Удалёнов');
    const before = await manager.post<AbsenceItem>('/absences', absence(personaId, '2026-10-01', '2026-10-05'));
    await e2e.prisma.persona.update({ where: { id: personaId }, data: { deletedAt: new Date() } });

    const refused = await manager.post<ErrorResponse>('/absences', absence(personaId, '2026-11-01', '2026-11-05'));
    expect(refused.status).toBe(404);
    expect(refused.body.code).toBe('persona.notFound');

    const unknown = await manager.post<ErrorResponse>(
      '/absences',
      absence('00000000-0000-4000-8000-000000000000', '2026-11-01', '2026-11-05'),
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('persona.notFound');

    // Старые отсутствия остаются историей — видны в списке с отметкой.
    const listed = await manager.get<AbsenceItem[]>('/absences', { from: '2026-10-01', to: '2026-10-31', personas: personaId });
    expect(listed.body).toEqual([expect.objectContaining({ id: before.body.id, personaDeleted: true })]);
  });

  it('запись в журнале по сотруднику', async () => {
    const personaId = await persona('Журналов');
    const created = await manager.post<AbsenceItem>('/absences', absence(personaId, '2026-11-01', '2026-11-14'));
    await manager.put(`/absences/${created.body.id}`, absence(personaId, '2026-11-01', '2026-11-07', 'sick'));
    expect((await manager.delete(`/absences/${created.body.id}`)).status).toBe(204);
    expect((await manager.delete<ErrorResponse>(`/absences/${created.body.id}`)).status).toBe(404);

    const journal = await manager.get<JournalPage>('/events', { personas: personaId });
    expect(journal.status).toBe(200);
    const entries = journal.body.items as AuditJournalEntry[];
    expect(entries.map((entry) => [entry.type, entry.summary])).toEqual([
      ['absence.deleted', 'Журналов Иван: отсутствие удалено — больничный с 01.11.2026 по 07.11.2026'],
      ['absence.updated', 'Журналов Иван: отсутствие изменено — больничный с 01.11.2026 по 07.11.2026'],
      ['absence.created', 'Журналов Иван: отпуск с 01.11.2026 по 14.11.2026'],
    ]);
    expect(entries.every((entry) => entry.personaId === personaId && entry.personaName === 'Журналов Иван')).toBe(true);
  });
});
