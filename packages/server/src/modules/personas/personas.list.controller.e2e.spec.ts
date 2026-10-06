import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { localDateString, type ErrorResponse, type PersonaDetail, type PersonaListPage } from '@reflex/shared';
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

/**
 * Шаг 59: поиск, пагинация, сортировка `GET /personas`. Отдельный файл
 * от `personas.controller.e2e.spec.ts` (шаг 58, CRUD) — та же схема БД
 * этого файла размечена под сценарии списка и не пересекается с CRUD.
 */
describe('PersonasController — список (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('personas-list');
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

  async function createPersona(overrides: Record<string, unknown> = {}): Promise<PersonaDetail> {
    const manager = await e2e.operator(['personas.create']);
    const res = await manager.post<PersonaDetail>('/personas', personaPayload(overrides));
    expect(res.status).toBe(201);
    return res.body;
  }

  it('GET /personas без personas.view — 403', async () => {
    const noPermissions = await e2e.operator([]);
    const res = await noPermissions.get<ErrorResponse>('/personas');
    expect(res.status).toBe(403);
  });

  it('sort=password — 400', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<ErrorResponse>('/personas', { sort: 'password' });
    expect(res.status).toBe(400);
  });

  it('pageSize=101 и pageSize=4 — 400', async () => {
    const viewer = await e2e.operator(['personas.view']);
    expect((await viewer.get<ErrorResponse>('/personas', { pageSize: '101' })).status).toBe(400);
    expect((await viewer.get<ErrorResponse>('/personas', { pageSize: '4' })).status).toBe(400);
  });

  it('pageSize=17 — страница под высоту экрана принимается', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<PersonaListPage>('/personas', { pageSize: '17' });
    expect(res.status).toBe(200);
    expect(res.body.pageSize).toBe(17);
  });

  it('field=email — 400', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<ErrorResponse>('/personas', { q: 'x', field: 'email' });
    expect(res.status).toBe(400);
  });

  it('page=0 — 400', async () => {
    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<ErrorResponse>('/personas', { page: '0' });
    expect(res.status).toBe(400);
  });

  it('страница за пределами списка — пустой items и верный total', async () => {
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    await createPersona({ departmentId: department.id, accessGroupId: accessGroup.id });

    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<PersonaListPage>('/personas', { page: '99', pageSize: '25' });

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it('удалённые не попадают ни в items, ни в total', async () => {
    const department = await createDepartment(`Отдел-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
    const created = await createPersona({
      departmentId: department.id,
      accessGroupId: accessGroup.id,
      lastName: 'Удаляемый',
      firstName: 'Тест',
      middleName: null,
    });

    const manager = await e2e.operator(['personas.delete']);
    const deleteRes = await manager.delete(`/personas/${created.id}`);
    expect(deleteRes.status).toBe(204);

    const viewer = await e2e.operator(['personas.view']);
    const res = await viewer.get<PersonaListPage>('/personas', { q: 'Удаляемый Тест', pageSize: '25' });
    expect(res.status).toBe(200);
    expect(res.body.items.find((item) => item.id === created.id)).toBeUndefined();
  });

  describe('поиск', () => {
    it('по части фамилии', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Кузнецова',
        firstName: 'Анна',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'Кузнецов' });
      expect(res.status).toBe(200);
      expect(res.body.items.some((item) => item.id === persona.id)).toBe(true);
    });

    it('«Иван Иванов» находит «Иванов Иван» — слова в другом порядке', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Воронцов',
        firstName: 'Егор',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'Егор Воронцов' });
      expect(res.status).toBe(200);
      expect(res.body.items.some((item) => item.id === persona.id)).toBe(true);
    });

    it('без учёта регистра', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Соколова',
        firstName: 'Мария',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'СОКОЛОВА МАРИЯ' });
      expect(res.status).toBe(200);
      expect(res.body.items.some((item) => item.id === persona.id)).toBe(true);
    });

    it('«Федоров» находит «Фёдоров»', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Фёдоров',
        firstName: 'Пётр',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'Федоров' });
      expect(res.status).toBe(200);
      expect(res.body.items.some((item) => item.id === persona.id)).toBe(true);
    });

    it('по табельному номеру', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const personnelNumber = `PN-SEARCH-${Date.now()}`;
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        personnelNumber,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: personnelNumber });
      expect(res.status).toBe(200);
      expect(res.body.items.some((item) => item.id === persona.id)).toBe(true);
    });

    it('% не находит всех — ищется буквально', async () => {
      const department = await createDepartment(`Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      await createPersona({ departmentId: department.id, accessGroupId: accessGroup.id });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: '%' });
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.total).toBe(0);
    });
  });

  describe('поиск по выбранному полю', () => {
    async function idsFound(field: string, q: string): Promise<string[]> {
      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q, field, pageSize: '100' });
      expect(res.status).toBe(200);
      return res.body.items.map((item) => item.id);
    }

    async function createNamed(lastName: string, firstName: string, middleName: string | null): Promise<PersonaDetail> {
      const department = await createDepartment(`Поиск-Отдел-${Date.now()}-${lastName}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}-${lastName}`);
      return createPersona({ departmentId: department.id, accessGroupId: accessGroup.id, lastName, firstName, middleName });
    }

    it('lastName — по началу фамилии, имя не подходит', async () => {
      const persona = await createNamed('Полевой', 'Захар', 'Тимурович');
      expect(await idsFound('lastName', 'полев')).toContain(persona.id);
      expect(await idsFound('lastName', 'Захар')).not.toContain(persona.id);
      // Середина фамилии — не начало.
      expect(await idsFound('lastName', 'левой')).not.toContain(persona.id);
    });

    it('lastName — «Семенов» находит «Сёменова» (е и ё равны)', async () => {
      const persona = await createNamed('Сёменова', 'Ада', null);
      expect(await idsFound('lastName', 'Семенов')).toContain(persona.id);
    });

    it('firstName и middleName — каждое по своему полю', async () => {
      const persona = await createNamed('Гранатов', 'Святополк', 'Ярославич');
      expect(await idsFound('firstName', 'святоп')).toContain(persona.id);
      expect(await idsFound('firstName', 'Ярослав')).not.toContain(persona.id);
      expect(await idsFound('middleName', 'Ярослав')).toContain(persona.id);
      expect(await idsFound('middleName', 'Гранатов')).not.toContain(persona.id);
    });

    it('lastName — % и _ ищутся буквально', async () => {
      await createNamed('Процентов', 'Ян', null);
      expect(await idsFound('lastName', '%')).toEqual([]);
      expect(await idsFound('lastName', '_')).toEqual([]);
    });

    it('personnelNumber — не находит по фамилии', async () => {
      const department = await createDepartment(`Поиск-Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const personnelNumber = `PNF-${Date.now()}`;
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Табельнов',
        personnelNumber,
      });
      expect(await idsFound('personnelNumber', personnelNumber)).toContain(persona.id);
      expect(await idsFound('personnelNumber', 'Табельнов')).not.toContain(persona.id);
    });

    it('cards и plates — строка не похожа на номер → пустая выдача', async () => {
      await createNamed('Карточкин', 'Лев', null);
      expect(await idsFound('cards', 'Карточкин')).toEqual([]);
      expect(await idsFound('plates', 'Карточкин')).toEqual([]);
    });

    it('department, position, accessGroup — по части названия, е = ё', async () => {
      const department = await createDepartment(`Поиск-Склад Тёплый-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Ночные Сторожа-${Date.now()}`);
      const position = await createPosition(`Кладовщик-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        positionId: position.id,
        lastName: 'Складской',
      });
      expect(await idsFound('department', 'теплый')).toContain(persona.id);
      expect(await idsFound('position', 'кладовщ')).toContain(persona.id);
      expect(await idsFound('accessGroup', 'сторожа')).toContain(persona.id);
      expect(await idsFound('department', 'Складской')).not.toContain(persona.id);
    });

    it('phone — по цифрам, без учёта скобок и дефисов', async () => {
      const department = await createDepartment(`Поиск-Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const persona = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        phone: '+7 (916) 555-01-23',
      });
      expect(await idsFound('phone', '9165550123')).toContain(persona.id);
      expect(await idsFound('phone', '555-01')).toContain(persona.id);
      expect(await idsFound('phone', 'abc')).toEqual([]);
    });

    it('createdAt — день, месяц и год создания; недописанная дата — пусто', async () => {
      const persona = await createNamed('Сегодняшний', 'День', null);
      const now = new Date();
      const dd = String(now.getDate()).padStart(2, '0');
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      expect(await idsFound('createdAt', `${dd}.${mm}.${now.getFullYear()}`)).toContain(persona.id);
      expect(await idsFound('createdAt', `${mm}.${now.getFullYear()}`)).toContain(persona.id);
      expect(await idsFound('createdAt', String(now.getFullYear()))).toContain(persona.id);
      expect(await idsFound('createdAt', String(now.getFullYear() - 1))).not.toContain(persona.id);
      expect(await idsFound('createdAt', `${dd}.1`)).toEqual([]);
    });

    it('validity и photo — по статусу, как фильтр; неизвестный статус — пусто', async () => {
      const department = await createDepartment(`Поиск-Отдел-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-${Date.now()}`);
      const expired = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Истекший',
        validUntil: '2020-01-01',
      });
      expect(await idsFound('validity', 'expired')).toContain(expired.id);
      expect(await idsFound('validity', 'active')).not.toContain(expired.id);
      expect(await idsFound('photo', 'none')).toContain(expired.id);
      expect(await idsFound('validity', 'soon')).toEqual([]);
    });

    it('без field — по всем полям, как раньше', async () => {
      const persona = await createNamed('Всеполев', 'Остап', null);
      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'Остап Всеполев' });
      expect(res.body.items.map((item) => item.id)).toContain(persona.id);
    });
  });

  describe('сортировка', () => {
    it('position asc — сотрудники без должности в конце', async () => {
      const department = await createDepartment(`Отдел-Позиции-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-Позиции-${Date.now()}`);
      const position = await createPosition(`Должность-${Date.now()}`);

      const withPosition = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        positionId: position.id,
        lastName: 'Сзади',
        firstName: 'СПозицией',
        middleName: null,
      });
      const withoutPosition = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Ааа',
        firstName: 'БезПозиции',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', {
        sort: 'position',
        order: 'asc',
        pageSize: '100',
      });
      expect(res.status).toBe(200);

      const ids = res.body.items.map((item) => item.id);
      const withPositionIndex = ids.indexOf(withPosition.id);
      const withoutPositionIndex = ids.indexOf(withoutPosition.id);
      expect(withPositionIndex).toBeGreaterThanOrEqual(0);
      expect(withoutPositionIndex).toBeGreaterThan(withPositionIndex);
    });

    it('validUntil в обе стороны — бессрочные в конце', async () => {
      const department = await createDepartment(`Отдел-Срок-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-Срок-${Date.now()}`);

      const withDate = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Срочный',
        firstName: 'Работник',
        middleName: null,
        validUntil: '2026-06-15',
      });
      const unlimited = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Бессрочный',
        firstName: 'Работник',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);

      for (const order of ['asc', 'desc'] as const) {
        const res = await viewer.get<PersonaListPage>('/personas', { sort: 'validUntil', order, pageSize: '100' });
        expect(res.status).toBe(200);
        const ids = res.body.items.map((item) => item.id);
        expect(ids.indexOf(unlimited.id)).toBeGreaterThan(ids.indexOf(withDate.id));
      }
    });

    it('photo: asc — сначала с фото, desc — сначала без фото', async () => {
      const department = await createDepartment(`Отдел-Фото-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-Фото-${Date.now()}`);

      // «Аааа» без фото раньше «Яяяя» с фото по ФИО — сортировка обязана это перебить.
      const withoutPhoto = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Аабезфотов',
        firstName: 'Работник',
        middleName: null,
      });
      const withPhoto = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Яяфотов',
        firstName: 'Работник',
        middleName: null,
      });
      // Напрямую в БД: файл и превью тесту не нужны.
      await e2e.prisma.personaPhoto.create({
        data: {
          personaId: withPhoto.id,
          sha256: 'b'.repeat(64),
          mimeType: 'image/jpeg',
          sizeBytes: 100,
          width: 10,
          height: 10,
          hasPreview: false,
        },
      });

      const viewer = await e2e.operator(['personas.view']);

      const asc = await viewer.get<PersonaListPage>('/personas', { sort: 'photo', order: 'asc', pageSize: '100' });
      expect(asc.status).toBe(200);
      const ascIds = asc.body.items.map((item) => item.id);
      expect(ascIds.indexOf(withPhoto.id)).toBeGreaterThanOrEqual(0);
      expect(ascIds.indexOf(withoutPhoto.id)).toBeGreaterThan(ascIds.indexOf(withPhoto.id));

      const desc = await viewer.get<PersonaListPage>('/personas', { sort: 'photo', order: 'desc', pageSize: '100' });
      expect(desc.status).toBe(200);
      const descIds = desc.body.items.map((item) => item.id);
      expect(descIds.indexOf(withoutPhoto.id)).toBeGreaterThanOrEqual(0);
      expect(descIds.indexOf(withPhoto.id)).toBeGreaterThan(descIds.indexOf(withoutPhoto.id));
    });

    it('fio в обе стороны', async () => {
      const department = await createDepartment(`Отдел-ФИО-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-ФИО-${Date.now()}`);

      const alpha = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Абрамов',
        firstName: 'Артём',
        middleName: null,
      });
      const omega = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Яковлев',
        firstName: 'Ян',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);

      const asc = await viewer.get<PersonaListPage>('/personas', { sort: 'fio', order: 'asc', pageSize: '100' });
      const ascIds = asc.body.items.map((item) => item.id);
      expect(ascIds.indexOf(alpha.id)).toBeLessThan(ascIds.indexOf(omega.id));

      const desc = await viewer.get<PersonaListPage>('/personas', { sort: 'fio', order: 'desc', pageSize: '100' });
      const descIds = desc.body.items.map((item) => item.id);
      expect(descIds.indexOf(omega.id)).toBeLessThan(descIds.indexOf(alpha.id));
    });
  });

  describe('фильтр (шаг 63)', () => {
    it('dep=ex:<id>&depSub=1 — total без всего поддерева', async () => {
      const accessGroup = await createAccessGroup(`Группа-Фильтр-${Date.now()}`);
      const root = await createDepartment(`Отдел-Фильтр-${Date.now()}`);
      const childRes = await e2e
        .superadmin()
        .post<DepartmentBody>('/departments', { name: `Дочерний-Фильтр-${Date.now()}`, parentId: root.id });
      expect(childRes.status).toBe(201);

      await createPersona({ departmentId: root.id, accessGroupId: accessGroup.id });
      await createPersona({ departmentId: childRes.body.id, accessGroupId: accessGroup.id });
      await createPersona({ departmentId: childRes.body.id, accessGroupId: accessGroup.id });

      const viewer = await e2e.operator(['personas.view']);
      const all = await viewer.get<PersonaListPage>('/personas', { pageSize: '25' });
      const filtered = await viewer.get<PersonaListPage>('/personas', {
        dep: `ex:${root.id}`,
        depSub: '1',
        pageSize: '25',
      });

      expect(all.status).toBe(200);
      expect(filtered.status).toBe(200);
      expect(filtered.body.total).toBe(all.body.total - 3);
    });

    it('val=expired находит сотрудника со сроком «по вчера»', async () => {
      const department = await createDepartment(`Отдел-Истёк-${Date.now()}`);
      const accessGroup = await createAccessGroup(`Группа-Истёк-${Date.now()}`);
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      const expired = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Истёкший',
        firstName: 'Срок',
        middleName: null,
        validUntil: localDateString(yesterday),
      });
      const active = await createPersona({
        departmentId: department.id,
        accessGroupId: accessGroup.id,
        lastName: 'Истёкший',
        firstName: 'Бессрочный',
        middleName: null,
      });

      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<PersonaListPage>('/personas', { q: 'Истёкший', val: 'expired' });

      expect(res.status).toBe(200);
      const ids = res.body.items.map((item) => item.id);
      expect(ids).toContain(expired.id);
      expect(ids).not.toContain(active.id);
    });

    it('dep=zz:1 — 400', async () => {
      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<ErrorResponse>('/personas', { dep: 'zz:1' });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors?.dep).toBeDefined();
    });

    it('val=soon — 400', async () => {
      const viewer = await e2e.operator(['personas.view']);
      const res = await viewer.get<ErrorResponse>('/personas', { val: 'soon' });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors?.val).toBeDefined();
    });
  });

  it('страницы не пересекаются при равных значениях сортировки (30 сотрудников, department, pageSize 25)', async () => {
    const department = await createDepartment(`Отдел-Пагинация-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-Пагинация-${Date.now()}`);

    const manager = await e2e.operator(['personas.create']);
    const created: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const res = await manager.post<PersonaDetail>(
        '/personas',
        personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
      );
      expect(res.status).toBe(201);
      created.push(res.body.id);
    }

    const viewer = await e2e.operator(['personas.view']);
    const createdSet = new Set(created);

    const page1 = await viewer.get<PersonaListPage>('/personas', {
      sort: 'department',
      order: 'asc',
      page: '1',
      pageSize: '25',
    });
    const page2 = await viewer.get<PersonaListPage>('/personas', {
      sort: 'department',
      order: 'asc',
      page: '2',
      pageSize: '25',
    });

    expect(page1.status).toBe(200);
    expect(page2.status).toBe(200);

    const page1Ids = page1.body.items.filter((item) => createdSet.has(item.id)).map((item) => item.id);
    const page2Ids = page2.body.items.filter((item) => createdSet.has(item.id)).map((item) => item.id);
    const union = new Set([...page1Ids, ...page2Ids]);

    expect(union.size).toBe(created.length);
    expect(page1Ids.length + page2Ids.length).toBe(union.size);
  });

  it('пагинация: total верен, страницы не пересекаются и вместе покрывают всех сотрудников', async () => {
    const department = await createDepartment(`Отдел-Total-${Date.now()}`);
    const accessGroup = await createAccessGroup(`Группа-Total-${Date.now()}`);

    const manager = await e2e.operator(['personas.create']);
    const created: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const res = await manager.post<PersonaDetail>(
        '/personas',
        personaPayload({ departmentId: department.id, accessGroupId: accessGroup.id }),
      );
      expect(res.status).toBe(201);
      created.push(res.body.id);
    }

    const viewer = await e2e.operator(['personas.view']);
    const createdSet = new Set(created);
    const seen = new Set<string>();
    let total = 0;

    for (let page = 1; page <= 3; page += 1) {
      const res = await viewer.get<PersonaListPage>('/personas', {
        sort: 'createdAt',
        order: 'asc',
        page: String(page),
        pageSize: '25',
      });
      expect(res.status).toBe(200);
      total = res.body.total;
      for (const item of res.body.items) {
        if (!createdSet.has(item.id)) continue;
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
    }

    expect(seen.size).toBe(created.length);
    expect(total).toBeGreaterThanOrEqual(created.length);
  });
});
