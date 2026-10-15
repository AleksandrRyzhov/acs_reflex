import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaDetail, PersonaHistoryPage } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';

describe('PersonaHistoryController (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-history');
    admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
    accessGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
    ).body.id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function createPersona(lastName: string): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', {
      lastName,
      firstName: 'Иван',
      middleName: null,
      departmentId,
      accessGroupId,
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  /** Запись истории от выдачи карты (шаг 73). */
  async function addEntry(personaId: string, cardNo: string): Promise<void> {
    const res = await admin.post(`/personas/${personaId}/cards`, { number: cardNo });
    expect(res.status).toBe(201);
  }

  it('только с personas.view — 403, с personas.history — 200', async () => {
    const id = await createPersona('Правов');
    const viewer = await e2e.operator(['personas.view']);
    const historian = await e2e.operator(['personas.history']);

    expect((await viewer.get(`/personas/${id}/history`)).status).toBe(403);
    expect((await historian.get(`/personas/${id}/history`)).status).toBe(200);
  });

  it('несуществующий сотрудник — 404, невалидный id — 400, cursor=abc — 400', async () => {
    const id = await createPersona('Валидаторов');

    const missing = await admin.get<ErrorResponse>(`/personas/${crypto.randomUUID()}/history`);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('common.notFound');

    expect((await admin.get(`/personas/not-a-uuid/history`)).status).toBe(400);
    expect((await admin.get(`/personas/${id}/history?cursor=abc`)).status).toBe(400);
  });

  it('история мягко удалённого сотрудника доступна', async () => {
    const id = await createPersona('Удалёнов');
    await addEntry(id, '0012345601');
    expect((await admin.delete(`/personas/${id}`)).status).toBe(204);

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
  });

  it('ответ сериализуется, id — строка', async () => {
    const id = await createPersona('Сериализов');
    await addEntry(id, '0012345678');

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    // Новые сверху: запись теста, под ней — persona.created от создания.
    expect(res.body.items).toHaveLength(2);
    const [entry] = res.body.items;
    expect(typeof entry!.id).toBe('string');
    expect(entry!.identifierValue).toBe('0012345678');
    expect(entry!.title).toBe('Присвоение карты');
    expect(res.body.nextCursor).toBeNull();
  });

  describe('запись истории при создании, изменении и удалении (шаг 72)', () => {
    let factoryId: string;
    let shop1Id: string;
    let commonGroupId: string;
    let nightGroupId: string;

    beforeAll(async () => {
      factoryId = await createDepartment('Завод', null);
      shop1Id = await createDepartment('Цех 1', factoryId);
      commonGroupId = await createAccessGroup('Общая');
      nightGroupId = await createAccessGroup('Ночная смена');
    });

    async function createDepartment(name: string, parentId: string | null): Promise<string> {
      const res = await admin.post<{ id: string }>('/departments', { name, parentId });
      expect(res.status).toBe(201);
      return res.body.id;
    }

    async function createAccessGroup(name: string): Promise<string> {
      const res = await admin.post<{ id: string }>('/access-groups', { name, description: null, items: [] });
      expect(res.status).toBe(201);
      return res.body.id;
    }

    function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
      return {
        lastName: 'Историков',
        firstName: 'Пётр',
        middleName: null,
        personnelNumber: null,
        departmentId: shop1Id,
        accessGroupId: commonGroupId,
        positionId: null,
        phone: null,
        note: null,
        validFrom: null,
        validUntil: null,
        ...overrides,
      };
    }

    async function create(overrides: Record<string, unknown> = {}): Promise<string> {
      const res = await admin.post<PersonaDetail>('/personas', payload(overrides));
      expect(res.status).toBe(201);
      return res.body.id;
    }

    /** Лента от старых к новым — так проще читать ожидания. */
    async function history(personaId: string): Promise<PersonaHistoryPage['items']> {
      const res = await admin.get<PersonaHistoryPage>(`/personas/${personaId}/history`);
      expect(res.status).toBe(200);
      return res.body.items.toReversed();
    }

    it('создание пишет начальные значения', async () => {
      const id = await create({ lastName: 'Начальнов' });

      const entries = await history(id);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.type).toBe('persona.created');
      expect(entries[0]!.changes).toEqual([
        { field: 'lastName', before: null, after: 'Начальнов' },
        { field: 'firstName', before: null, after: 'Пётр' },
        // Пол обязателен, по умолчанию мужской (шаг 164) — есть у каждого с создания.
        { field: 'gender', before: null, after: 'Мужской' },
        { field: 'department', before: null, after: 'Завод / Цех 1' },
        { field: 'accessGroup', before: null, after: 'Общая' },
      ]);
      expect(entries[0]!.changes.some((change) => change.field === 'middleName')).toBe(false);
    });

    it('изменение одного поля — одна запись с одним изменением', async () => {
      const id = await create({ lastName: 'Сменов' });

      const res = await admin.put(`/personas/${id}`, payload({ lastName: 'Сменов', accessGroupId: nightGroupId }));
      expect(res.status).toBe(200);

      const entries = await history(id);
      expect(entries).toHaveLength(2);
      expect(entries[1]!.type).toBe('persona.updated');
      expect(entries[1]!.changes).toEqual([{ field: 'accessGroup', before: 'Общая', after: 'Ночная смена' }]);
    });

    it('e-mail и Telegram сохраняются (Telegram — без «@») и попадают в историю', async () => {
      const id = await create({ lastName: 'Контактов' });

      const res = await admin.put<PersonaDetail>(
        `/personas/${id}`,
        payload({ lastName: 'Контактов', email: 'kontaktov@mail.ru', telegram: 'https://t.me/kontaktov' }),
      );
      expect(res.status).toBe(200);
      expect(res.body.email).toBe('kontaktov@mail.ru');
      expect(res.body.telegram).toBe('kontaktov');

      const entries = await history(id);
      expect(entries[1]!.changes).toEqual([
        { field: 'email', before: null, after: 'kontaktov@mail.ru' },
        { field: 'telegram', before: null, after: 'kontaktov' },
      ]);
    });

    it('пол: не передан — мужской; сохраняется и попадает в историю подписью', async () => {
      const id = await create({ lastName: 'Полова' });
      expect((await admin.get<PersonaDetail>(`/personas/${id}`)).body.gender).toBe('male');

      const res = await admin.put<PersonaDetail>(`/personas/${id}`, payload({ lastName: 'Полова', gender: 'female' }));
      expect(res.status).toBe(200);
      expect(res.body.gender).toBe('female');

      const entries = await history(id);
      expect(entries[1]!.changes).toEqual([{ field: 'gender', before: 'Мужской', after: 'Женский' }]);
    });

    it('пол — только мужской или женский', async () => {
      const id = await create({ lastName: 'Непонятнов' });
      const res = await admin.put<ErrorResponse>(`/personas/${id}`, payload({ lastName: 'Непонятнов', gender: 'other' }));
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors?.gender).toBeDefined();
      await expectRejects(() => e2e.prisma.persona.update({ where: { id }, data: { gender: 'other' } }));
    });

    it('сохранение без изменений не пишет ни события, ни истории', async () => {
      const id = await create({ lastName: 'Неизменнов' });
      const eventsBefore = await e2e.prisma.event.count({ where: { personaId: id } });

      const res = await admin.put(`/personas/${id}`, payload({ lastName: 'Неизменнов' }));
      expect(res.status).toBe(200);

      expect(await e2e.prisma.event.count({ where: { personaId: id } })).toBe(eventsBefore);
      expect(await history(id)).toHaveLength(1);
    });

    it('несколько полей за одно сохранение — одна запись, изменения в порядке полей', async () => {
      const id = await create({ lastName: 'Многополев' });

      const res = await admin.put(
        `/personas/${id}`,
        payload({ lastName: 'Многополев', validUntil: '2027-01-31', phone: '+79991234567', departmentId: factoryId }),
      );
      expect(res.status).toBe(200);

      const entries = await history(id);
      expect(entries).toHaveLength(2);
      expect(entries[1]!.changes).toEqual([
        { field: 'department', before: 'Завод / Цех 1', after: 'Завод' },
        { field: 'phone', before: null, after: '+79991234567' },
        { field: 'validUntil', before: null, after: '2027-01-31' },
      ]);
    });

    it('история хранит имя на момент изменения', async () => {
      const nightId = await createAccessGroup('Ночная');
      const id = await create({ lastName: 'Снимков' });
      expect((await admin.put(`/personas/${id}`, payload({ lastName: 'Снимков', accessGroupId: nightId }))).status).toBe(
        200,
      );

      const renamed = await admin.put(`/access-groups/${nightId}`, { name: 'Ночная-2', description: null, items: [] });
      expect(renamed.status).toBe(200);

      const entries = await history(id);
      expect(entries[1]!.changes).toEqual([{ field: 'accessGroup', before: 'Общая', after: 'Ночная' }]);
    });

    it('перевод между одноимёнными подразделениями виден', async () => {
      const shop1Store = await createDepartment('Склад', await createDepartment('Цех А', null));
      const shop2Store = await createDepartment('Склад', await createDepartment('Цех Б', null));
      const id = await create({ lastName: 'Кладовщиков', departmentId: shop1Store });

      const res = await admin.put(`/personas/${id}`, payload({ lastName: 'Кладовщиков', departmentId: shop2Store }));
      expect(res.status).toBe(200);

      const entries = await history(id);
      expect(entries).toHaveLength(2);
      expect(entries[1]!.changes).toEqual([{ field: 'department', before: 'Цех А / Склад', after: 'Цех Б / Склад' }]);
    });

    it('удаление — запись persona.deleted без changes', async () => {
      const id = await create({ lastName: 'Уволенов' });
      expect((await admin.delete(`/personas/${id}`)).status).toBe(204);

      const entries = await history(id);
      expect(entries.at(-1)!.type).toBe('persona.deleted');
      expect(entries.at(-1)!.changes).toEqual([]);
    });

    it('отказ — ни события, ни истории', async () => {
      await create({ lastName: 'Владельцев', personnelNumber: 'TAB-72' });
      const id = await create({ lastName: 'Претендентов' });
      const eventsBefore = await e2e.prisma.event.count();
      const historyBefore = await e2e.prisma.personaChange.count();

      const res = await admin.put<ErrorResponse>(
        `/personas/${id}`,
        payload({ lastName: 'Претендентов', personnelNumber: 'TAB-72' }),
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('persona.personnelNumberTaken');

      expect(await e2e.prisma.event.count()).toBe(eventsBefore);
      expect(await e2e.prisma.personaChange.count()).toBe(historyBefore);
    });

    it('одновременные сохранения не теряют «было»', async () => {
      const id = await create({ lastName: 'Гонкин', phone: '000' });

      // Транзакция сохранения длится миллисекунды, и без помощи второй PUT почти
      // всегда начинается после коммита первого — тест прошёл бы и без блокировки.
      // Поэтому строку держит сам тест, пока оба запроса не дойдут до неё:
      // без lockById в сервисе оба успели бы прочитать «было» = '000'.
      let saves!: Promise<[Awaited<ReturnType<E2eClient['put']>>, Awaited<ReturnType<E2eClient['put']>>]>;
      await e2e.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM personas WHERE id = ${id}::uuid FOR UPDATE`;
        saves = Promise.all([
          admin.put(`/personas/${id}`, payload({ lastName: 'Гонкин', phone: '111' })),
          admin.put(`/personas/${id}`, payload({ lastName: 'Гонкин', phone: '222' })),
        ]);
        await Bun.sleep(500);
      });
      const [first, second] = await saves;
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);

      const updates = (await history(id)).filter((entry) => entry.type === 'persona.updated');
      expect(updates).toHaveLength(2);
      const [earlier, later] = updates.map((entry) => entry.changes[0]!);
      expect(earlier!.before).toBe('000');
      // Без блокировки строки оба «было» совпали бы с исходным '000'.
      expect(later!.before).toBe(earlier!.after);
    });
  });
});
