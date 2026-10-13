import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  BulkApplyResult,
  BulkCondition,
  BulkPreview,
  DeletedPersonaPage,
  ErrorResponse,
  PersonaCardInfo,
  PersonaDetail,
  PersonaHistoryPage,
  PersonaListPage,
  PersonaRestoreResult,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { buildJpeg } from '../../testing/test-images';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from './photo/photo-preview';

/** Превью не нужно: восстановление от него не зависит, а картинки здесь не проверяются. */
const noPreview: PhotoPreviewGenerator = { available: false, generate: async () => false };

describe('Корзина удалённых сотрудников (e2e, шаг 78)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let storageDir: string;
  let departmentId: string;
  let accessGroupId: string;
  let adminName: string;

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'reflex-photos-trash-'));
    e2e = await createE2eApp('personas-deleted', {
      config: { photoStorageDir: storageDir },
      override: (builder) => builder.overrideProvider(PHOTO_PREVIEW_GENERATOR).useValue(noPreview),
    });
    admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
    accessGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
    ).body.id;
    const superadmin = await e2e.prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    adminName = superadmin.displayName ?? superadmin.login;
  });

  afterAll(async () => {
    await e2e?.close();
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
  });

  // Схема БД общая на файл: у каждого теста своя фамилия, иначе тесты
  // сталкивались бы как однофамильцы (persona.fioExists) и в поиске.
  // Цифры в ФИО регулярка не пропускает — суффикс из букв.
  let sequence = 0;
  function uniqueLastName(base: string): string {
    sequence += 1;
    return `${base}${'а'.repeat(sequence)}`;
  }

  function payload(lastName: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      lastName,
      firstName: 'Иван',
      middleName: null,
      personnelNumber: null,
      departmentId,
      accessGroupId,
      positionId: null,
      phone: null,
      note: null,
      validFrom: null,
      validUntil: null,
      ...overrides,
    };
  }

  async function createPersona(lastName: string, overrides: Record<string, unknown> = {}): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', { ...payload(lastName, overrides), confirmDuplicateFio: true });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function deletePersona(id: string): Promise<void> {
    expect((await admin.delete(`/personas/${id}`)).status).toBe(204);
  }

  function restore(id: string, body: Record<string, unknown> = {}, client: E2eClient = admin) {
    return client.post<PersonaRestoreResult & ErrorResponse>(`/personas/${id}/restore`, body);
  }

  async function trash(q: string): Promise<DeletedPersonaPage> {
    const res = await admin.get<DeletedPersonaPage>('/personas/deleted', { q });
    expect(res.status).toBe(200);
    return res.body;
  }

  async function restoredEvents(id: string): Promise<number> {
    return e2e.prisma.event.count({ where: { personaId: id, type: 'persona.restored' } });
  }

  it('GET /personas/deleted не превращается в 400 из-за маршрута :id', async () => {
    const res = await admin.get<DeletedPersonaPage & ErrorResponse>('/personas/deleted');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
  });

  it('удалённый виден в корзине и не виден в списке', async () => {
    const lastName = uniqueLastName('Корзинов');
    const id = await createPersona(lastName);
    await deletePersona(id);

    const page = await trash(lastName);
    expect(page.items.map((item) => item.id)).toEqual([id]);
    expect(page.total).toBe(1);
    expect(page.items[0]!.fio).toBe(`${lastName} Иван`);
    expect(page.items[0]!.department.id).toBe(departmentId);

    const list = await admin.get<PersonaListPage>('/personas', { q: lastName });
    expect(list.body.items).toEqual([]);
  });

  it('активный не виден в корзине', async () => {
    const lastName = uniqueLastName('Живов');
    await createPersona(lastName);
    expect((await trash(lastName)).items).toEqual([]);
  });

  describe('в корзине видно, кто удалил', () => {
    it('одиночное удаление', async () => {
      const lastName = uniqueLastName('Одиночкин');
      const id = await createPersona(lastName);
      await deletePersona(id);

      const [item] = (await trash(lastName)).items;
      expect(item!.deletedBy).toBe(adminName);
    });

    it('удаление пачкой (шаг 76)', async () => {
      const bulkDepartmentId = (
        await admin.post<{ id: string }>('/departments', { name: 'Пачка', parentId: null })
      ).body.id;
      const lastName = uniqueLastName('Пачкин');
      const id = await createPersona(lastName, { departmentId: bulkDepartmentId });

      const conditions: BulkCondition[] = [
        { join: 'and', negate: false, field: 'department', ids: [bulkDepartmentId], withDescendants: true },
      ];
      const preview = await admin.post<BulkPreview>('/personas/bulk/preview', { conditions, operation: { kind: 'delete' } });
      expect(preview.status).toBe(200);
      const applied = await admin.post<BulkApplyResult>('/personas/bulk/delete', {
        conditions,
        today: preview.body.today,
        fingerprint: preview.body.fingerprint,
      });
      expect(applied.status).toBe(200);

      const [item] = (await trash(lastName)).items;
      expect(item!.id).toBe(id);
      expect(item!.deletedBy).toBe(adminName);
    });

    it('удалён прямой записью без истории — deletedBy = null', async () => {
      const lastName = uniqueLastName('Беспамятов');
      const id = await createPersona(lastName);
      await e2e.prisma.persona.update({ where: { id }, data: { deletedAt: new Date() } });

      const [item] = (await trash(lastName)).items;
      expect(item!.id).toBe(id);
      expect(item!.deletedBy).toBeNull();
    });
  });

  it('восстановленный возвращается без пропусков, но с фото', async () => {
    const id = await createPersona(uniqueLastName('Фотов'));
    const card = await admin.post<PersonaCardInfo>(`/personas/${id}/cards`, { number: '7800000001' });
    expect(card.status).toBe(201);
    expect((await admin.put(`/personas/${id}/pin`, { pin: '781478' })).status).toBe(204);
    const photo = await admin.raw(`/personas/${id}/photo`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: buildJpeg(200, 200, { seed: 78 }),
    });
    expect(photo.status).toBe(200);

    await deletePersona(id);
    const res = await restore(id);
    expect(res.status).toBe(200);
    expect(res.body.persona.id).toBe(id);

    const detail = await admin.get<PersonaDetail>(`/personas/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.cards).toEqual([]);
    expect(detail.body.plates).toEqual([]);
    expect(detail.body.hasPin).toBe(false);
    expect(detail.body.photo).not.toBeNull();

    // Номер бывшей карты свободен — его можно выдать другому.
    const other = await createPersona(uniqueLastName('Другов'));
    expect((await admin.post(`/personas/${other}/cards`, { number: '7800000001' })).status).toBe(201);
  });

  it('занятый табельный номер очищается при восстановлении', async () => {
    const a = await createPersona(uniqueLastName('Прежнев'), { personnelNumber: '78123' });
    await deletePersona(a);
    const bLastName = uniqueLastName('Новиков');
    const b = await createPersona(bLastName, { personnelNumber: '78123' });

    const res = await restore(a);
    expect(res.status).toBe(200);
    expect(res.body.persona.personnelNumber).toBeNull();
    expect(res.body.clearedPersonnelNumber).toEqual({ number: '78123', ownerId: b, ownerFio: `${bLastName} Иван` });

    const history = await admin.get<PersonaHistoryPage>(`/personas/${a}/history`);
    const [entry] = history.body.items;
    expect(entry!.type).toBe('persona.restored');
    expect(entry!.changes).toEqual([{ field: 'personnelNumber', before: '78123', after: null }]);

    // Номер остался у Б.
    expect((await admin.get<PersonaDetail>(`/personas/${b}`)).body.personnelNumber).toBe('78123');
  });

  it('свободный табельный номер сохраняется', async () => {
    const id = await createPersona(uniqueLastName('Сохранов'), { personnelNumber: '78456' });
    await deletePersona(id);

    const res = await restore(id);
    expect(res.status).toBe(200);
    expect(res.body.persona.personnelNumber).toBe('78456');
    expect(res.body.clearedPersonnelNumber).toBeNull();

    const history = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(history.body.items[0]!.type).toBe('persona.restored');
    expect(history.body.items[0]!.changes).toEqual([]);
  });

  it('однофамилец — предупреждение, а не запрет', async () => {
    const lastName = uniqueLastName('Двойников');
    const old = await createPersona(lastName);
    await deletePersona(old);
    const fresh = await createPersona(lastName);

    const warned = await restore(old);
    expect(warned.status).toBe(409);
    expect(warned.body.code).toBe('persona.fioExists');
    expect(warned.body.confirmable).toBe(true);
    expect(warned.body.params?.personaId).toBe(fresh);
    expect(await restoredEvents(old)).toBe(0);

    const confirmed = await restore(old, { confirmDuplicateFio: true });
    expect(confirmed.status).toBe(200);
  });

  it('восстановить неудалённого нельзя, повторное восстановление — 404', async () => {
    const id = await createPersona(uniqueLastName('Активнов'));
    const active = await restore(id);
    expect(active.status).toBe(404);
    expect(active.body.code).toBe('common.notFound');

    await deletePersona(id);
    expect((await restore(id)).status).toBe(200);
    const again = await restore(id);
    expect(again.status).toBe(404);
    expect(again.body.code).toBe('common.notFound');
  });

  it('одновременное восстановление — одно успешное', async () => {
    const id = await createPersona(uniqueLastName('Гонкин'));
    await deletePersona(id);

    const results = await Promise.all([restore(id), restore(id)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 404]);
    expect(await restoredEvents(id)).toBe(1);
  });

  it('восстановление пишет событие persona.restored и запись истории', async () => {
    const lastName = uniqueLastName('Событиев');
    const id = await createPersona(lastName);
    await deletePersona(id);
    expect((await restore(id)).status).toBe(200);

    const event = await e2e.prisma.event.findFirst({ where: { personaId: id, type: 'persona.restored' } });
    expect(event).not.toBeNull();
    expect(event!.personaNameSnapshot).toBe(`${lastName} Иван`);

    const history = await e2e.prisma.personaChange.findMany({ where: { personaId: id, type: 'persona.restored' } });
    expect(history).toHaveLength(1);
    expect(history[0]!.actorNameSnapshot).toBe(adminName);

    // И вернулся в список.
    const list = await admin.get<PersonaListPage>('/personas', { q: lastName });
    expect(list.body.items.map((item) => item.id)).toEqual([id]);
  });

  describe('права', () => {
    it('корзина с personas.view — 200', async () => {
      const viewer = await e2e.operator(['personas.view']);
      expect((await viewer.get('/personas/deleted')).status).toBe(200);
    });

    it('корзина без прав — 403', async () => {
      const nobody = await e2e.operator([]);
      expect((await nobody.get('/personas/deleted')).status).toBe(403);
    });

    it('восстановление только с personas.view — 403, с personas.delete — 200', async () => {
      const id = await createPersona(uniqueLastName('Правов'));
      await deletePersona(id);

      const viewer = await e2e.operator(['personas.view']);
      const denied = await restore(id, {}, viewer);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('permission.denied');

      const deleter = await e2e.operator(['personas.delete']);
      expect((await restore(id, {}, deleter)).status).toBe(200);
    });
  });

  it('поиск в корзине по ФИО и табельному номеру', async () => {
    const lastName = uniqueLastName('Искомов');
    const byName = await createPersona(lastName);
    const byNumber = await createPersona(uniqueLastName('Номеров'), { personnelNumber: 'ТБ-78901' });
    await deletePersona(byName);
    await deletePersona(byNumber);

    expect((await trash(lastName.toLowerCase())).items.map((item) => item.id)).toEqual([byName]);
    expect((await trash('78901')).items.map((item) => item.id)).toEqual([byNumber]);
  });

  it('сортировка — сначала недавно удалённые', async () => {
    const lastName = uniqueLastName('Порядков');
    const first = await createPersona(lastName, { firstName: 'Первый' });
    const second = await createPersona(lastName, { firstName: 'Второй' });
    const third = await createPersona(lastName, { firstName: 'Третий' });
    await deletePersona(second);
    await deletePersona(first);
    await deletePersona(third);

    expect((await trash(lastName)).items.map((item) => item.id)).toEqual([third, first, second]);
  });
});
