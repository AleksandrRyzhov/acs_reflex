import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { presetToReportQuery, type ErrorResponse, type ReportPreset } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { REPORT_PRESET_PERMISSIONS, reportPresetPermissionsFromCatalog } from './report-presets.service';

/**
 * «Мои отчёты» — `/report-presets` (шаг 147, ADR-0029, п. 8). Право на тип
 * отчёта подменено у «Эвакуационного списка»: пока все отчёты под
 * `reports.view`, иначе отказ по праву нечем проверить.
 */
describe('Сохранённые отчёты — /report-presets (e2e)', () => {
  let e2e: E2eApp;
  let owner: E2eClient;
  let stranger: E2eClient;
  let departmentId: string;
  let personaId: string;
  let territoryId: number;

  beforeAll(async () => {
    e2e = await createE2eApp('report-presets', {
      override: (builder) =>
        builder
          .overrideProvider(REPORT_PRESET_PERMISSIONS)
          .useValue({ ...reportPresetPermissionsFromCatalog(), evacuation: 'users.view' }),
    });
    owner = await e2e.operator(['reports.view']);
    stranger = await e2e.operator(['reports.view']);

    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Наборы', slot: 42 } })).id;
    personaId = (
      await e2e.prisma.persona.create({
        data: {
          lastName: 'Петров',
          firstName: 'Пётр',
          middleName: null,
          searchName: 'петров петр',
          departmentId,
          accessGroupId: groupId,
          deletedAt: new Date(),
        },
      })
    ).id;
    territoryId = (await e2e.prisma.territory.create({ data: { name: 'Архив', deletedAt: new Date() } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function door(name: string): Promise<string> {
    return (await e2e.prisma.device.create({ data: { name } })).id;
  }

  async function save(client: E2eClient, body: Record<string, unknown>) {
    return client.post<ReportPreset & ErrorResponse>('/report-presets', { reportType: 'passages', ...body });
  }

  it('набор сохраняется и читается с областью и именами', async () => {
    const deviceId = await door('Проходная наборов');

    const created = await save(owner, {
      name: '  Склад — вчера  ',
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-13',
      departments: [departmentId, departmentId],
      includeNested: false,
      personas: [personaId],
      territories: [territoryId],
      devices: [deviceId],
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Склад — вчера',
      reportType: 'passages',
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-13',
      includeNested: false,
      departments: [{ id: departmentId, name: 'Склад' }],
      personas: [{ id: personaId, name: 'Петров Пётр', deleted: true }],
      territories: [{ id: territoryId, name: 'Архив', hidden: true }],
      devices: [{ id: deviceId, name: 'Проходная наборов' }],
    });

    const one = await owner.get<ReportPreset>(`/report-presets/${created.body.id}`);
    expect(one.status).toBe(200);
    expect(one.body).toEqual(created.body);

    const list = await owner.get<ReportPreset[]>('/report-presets');
    expect(list.body.map((preset) => preset.id)).toContain(created.body.id);

    // Набор → параметры отчёта: пустых списков нет, даты — только у своего периода.
    expect(presetToReportQuery(created.body)).toEqual({
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-13',
      departments: [departmentId],
      includeNested: false,
      personas: [personaId],
      territories: [territoryId],
      devices: [deviceId],
    });

    // Даты у не своего периода не хранятся.
    const yesterday = await save(owner, { name: 'Вчера', period: 'yesterday', from: '2026-10-01', to: '2026-10-02' });
    expect(yesterday.status).toBe(201);
    expect(yesterday.body).toMatchObject({ period: 'yesterday', from: null, to: null, departments: [] });

    // Изменение — замена целиком; аудит — по строке на операцию.
    const updated = await owner.put<ReportPreset>(`/report-presets/${yesterday.body.id}`, {
      name: 'Вчера по складу',
      reportType: 'passages',
      period: 'yesterday',
      departments: [departmentId],
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ name: 'Вчера по складу', departments: [{ id: departmentId }] });

    const audit = await e2e.prisma.event.findMany({
      where: { entityType: 'reportPreset', entityId: yesterday.body.id },
      orderBy: { id: 'asc' },
    });
    expect(audit.map((event) => event.type)).toEqual(['reportPreset.created', 'reportPreset.updated']);
  });

  it('чужой набор — 404 на чтение, изменение и удаление', async () => {
    const created = await save(owner, { name: 'Только мой' });
    const path = `/report-presets/${created.body.id}`;

    const read = await stranger.get<ErrorResponse>(path);
    const update = await stranger.put<ErrorResponse>(path, { name: 'Чужой', reportType: 'passages' });
    const remove = await stranger.delete<ErrorResponse>(path);

    for (const res of [read, update, remove]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('common.notFound');
    }
    expect((await stranger.get<ReportPreset[]>('/report-presets')).body).toEqual([]);
    // Набор на месте и не изменён.
    expect((await owner.get<ReportPreset>(path)).body.name).toBe('Только мой');

    // Свой — удаляется.
    expect((await owner.delete(path)).status).toBe(204);
    expect((await owner.get(path)).status).toBe(404);
    // Несуществующий — тот же ответ.
    expect((await owner.delete(`/report-presets/${randomUUID()}`)).status).toBe(404);
  });

  it('нельзя сохранить отчёт без права на него', async () => {
    const created = await save(owner, { name: 'Проходы' });

    const denied = await save(owner, { name: 'Эвакуация', reportType: 'evacuation' });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('permission.denied');

    const changed = await owner.put<ErrorResponse>(`/report-presets/${created.body.id}`, {
      name: 'Проходы',
      reportType: 'evacuation',
    });
    expect(changed.status).toBe(403);
    expect(changed.body.code).toBe('permission.denied');

    // С правом на отчёт — можно.
    const admin = await save(e2e.superadmin(), { name: 'Эвакуация', reportType: 'evacuation' });
    expect(admin.status).toBe(201);

    // Неизвестный тип — ошибка проверки, а не отказ в праве.
    const unknown = await save(owner, { name: 'Неизвестный', reportType: 'timesheet-old' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.fieldErrors).toHaveProperty('reportType');
  });

  it('custom без дат — 400; from > to — 400', async () => {
    const noDates = await save(owner, { name: 'Свой без дат', period: 'custom' });
    expect(noDates.status).toBe(400);
    expect(noDates.body.fieldErrors).toHaveProperty('from');
    expect(noDates.body.fieldErrors).toHaveProperty('to');

    const reversed = await save(owner, { name: 'Наоборот', period: 'custom', from: '2026-10-13', to: '2026-10-01' });
    expect(reversed.status).toBe(400);
    expect(reversed.body.fieldErrors).toHaveProperty('to');
  });

  it('имя занято у этого владельца — 409 с fieldErrors.name; у другого — можно', async () => {
    expect((await save(owner, { name: 'Склад — неделя', period: 'thisWeek' })).status).toBe(201);

    const taken = await save(owner, { name: 'Склад — неделя', period: 'lastWeek' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('reportPreset.nameTaken');
    expect(taken.body.fieldErrors?.name).toBe(taken.body.message);

    const other = await save(stranger, { name: 'Склад — неделя', period: 'thisWeek' });
    expect(other.status).toBe(201);

    // Переименование в занятое — тот же ответ.
    const second = await save(owner, { name: 'Склад — месяц', period: 'thisMonth' });
    const rename = await owner.put<ErrorResponse>(`/report-presets/${second.body.id}`, {
      name: 'Склад — неделя',
      reportType: 'passages',
      period: 'thisMonth',
    });
    expect(rename.status).toBe(409);
    expect(rename.body.fieldErrors).toHaveProperty('name');
  });

  it('удаление двери убирает её из области набора', async () => {
    const keep = await door('Ворота');
    const gone = await door('Калитка');
    const created = await save(owner, { name: 'По дверям', devices: [keep, gone] });
    expect(created.body.devices.map((device) => device.name)).toEqual(['Ворота', 'Калитка']);

    await e2e.prisma.device.delete({ where: { id: gone } });

    const read = await owner.get<ReportPreset>(`/report-presets/${created.body.id}`);
    expect(read.body.devices).toEqual([{ id: keep, name: 'Ворота' }]);
  });
});
