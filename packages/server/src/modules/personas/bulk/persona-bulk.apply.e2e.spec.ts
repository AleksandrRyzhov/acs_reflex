import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  localDateString,
  type BulkApplyResult,
  type BulkCondition,
  type BulkOperation,
  type BulkPreview,
  type ErrorResponse,
  type PersonaCardInfo,
  type PersonaDetail,
} from '@reflex/shared';
import { fromDbDate } from '../../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';

/**
 * Шаг 76: применение массовой операции и удаление пачкой. Каждое правило —
 * отдельный именованный тест; отпечаток берётся из ответа предпросмотра.
 *
 * Тесты делят одно приложение, поэтому у каждого своё подразделение
 * и первое условие — «в этом подразделении»: чужие сотрудники в отбор не попадают.
 */
describe('PersonaBulkController — применение (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let bulkOperator: E2eClient;
  let defaultGroupId: string;
  let sequence = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-bulk-apply');
    admin = e2e.superadmin();
    bulkOperator = await e2e.operator(['personas.bulk', 'personas.delete', 'personas.update']);
    defaultGroupId = await createGroup('По умолчанию');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  /** Имена справочников уникальны — у каждого теста свой суффикс. */
  function unique(name: string): string {
    sequence += 1;
    return `${name} ${sequence}`;
  }

  async function createGroup(name: string): Promise<string> {
    const res = await admin.post<{ id: string }>('/access-groups', { name, description: null, items: [] });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function createDepartment(name: string, parentId: string | null = null): Promise<string> {
    const res = await admin.post<{ id: string }>('/departments', { name, parentId });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function createPosition(name: string): Promise<string> {
    const res = await admin.post<{ id: string }>('/positions', { name });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  function personaPayload(lastName: string, fields: Record<string, unknown>): Record<string, unknown> {
    return {
      lastName,
      firstName: 'Иван',
      middleName: null,
      personnelNumber: null,
      accessGroupId: defaultGroupId,
      positionId: null,
      phone: null,
      note: null,
      validFrom: null,
      validUntil: null,
      ...fields,
    };
  }

  async function createPersona(
    lastName: string,
    fields: { departmentId: string } & Record<string, unknown>,
  ): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', personaPayload(lastName, fields));
    expect(res.status).toBe(201);
    return res.body.id;
  }

  function inDepartment(departmentId: string): BulkCondition {
    return { join: 'and', negate: false, field: 'department', ids: [departmentId], withDescendants: true };
  }

  async function preview(conditions: BulkCondition[], operation: BulkOperation): Promise<BulkPreview> {
    const res = await bulkOperator.post<BulkPreview>('/personas/bulk/preview', { conditions, operation });
    expect(res.status).toBe(200);
    return res.body;
  }

  function applyUpdate(
    conditions: BulkCondition[],
    operation: BulkOperation,
    seen: Pick<BulkPreview, 'today' | 'fingerprint'>,
    client: E2eClient = bulkOperator,
  ) {
    return client.post<BulkApplyResult & ErrorResponse>('/personas/bulk/update', {
      conditions,
      operation,
      today: seen.today,
      fingerprint: seen.fingerprint,
    });
  }

  function applyDelete(
    conditions: BulkCondition[],
    seen: Pick<BulkPreview, 'today' | 'fingerprint'>,
    client: E2eClient = bulkOperator,
  ) {
    return client.post<BulkApplyResult & ErrorResponse>('/personas/bulk/delete', {
      conditions,
      today: seen.today,
      fingerprint: seen.fingerprint,
    });
  }

  async function personaRow(id: string) {
    return e2e.prisma.persona.findUniqueOrThrow({ where: { id } });
  }

  async function historyOf(id: string) {
    return e2e.prisma.personaChange.findMany({ where: { personaId: id }, orderBy: { id: 'desc' } });
  }

  async function writeCounts(): Promise<[number, number]> {
    return Promise.all([e2e.prisma.event.count(), e2e.prisma.personaChange.count()]);
  }

  function shiftDate(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return localDateString(date);
  }

  it('предпросмотр совпадает с результатом', async () => {
    const departmentId = await createDepartment(unique('Приёмка'));
    const commonId = await createGroup(unique('Общая'));
    const guestsId = await createGroup(unique('Гости'));
    const nightName = unique('Ночная смена');
    const nightId = await createGroup(nightName);
    const guardId = await createPosition(unique('Охранник'));

    const commonGuards = [
      await createPersona('Агеев', { departmentId, accessGroupId: commonId, positionId: guardId }),
      await createPersona('Белов', { departmentId, accessGroupId: commonId, positionId: guardId }),
    ];
    const commonOthers = [
      await createPersona('Власов', { departmentId, accessGroupId: commonId }),
      await createPersona('Гусев', { departmentId, accessGroupId: commonId }),
    ];
    const guestGuards = [
      await createPersona('Дёмин', { departmentId, accessGroupId: guestsId, positionId: guardId }),
      await createPersona('Ершов', { departmentId, accessGroupId: guestsId, positionId: guardId }),
    ];

    const conditions: BulkCondition[] = [
      inDepartment(departmentId),
      { join: 'and', negate: true, field: 'position', ids: [guardId] },
    ];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: nightId };

    const seen = await preview(conditions, operation);
    expect(seen.affectedCount).toBe(2);

    const eventsBefore = await e2e.prisma.event.findMany({ select: { id: true } });
    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(2);

    const inNight = await e2e.prisma.persona.findMany({ where: { accessGroupId: nightId }, select: { id: true } });
    expect(inNight.map((row) => row.id).sort()).toEqual([...commonOthers].sort());

    const newEvents = await e2e.prisma.event.findMany({
      where: { id: { notIn: eventsBefore.map((event) => event.id) } },
    });
    expect(newEvents).toHaveLength(1);
    expect(newEvents[0]!.type).toBe('persona.bulkUpdated');
    expect(newEvents[0]!.affectedCount).toBe(2);
    expect(newEvents[0]!.accessGroupId).toBe(nightId);
    expect(newEvents[0]!.summary).toBe(`Смена группы доступа на «${nightName}»: изменено сотрудников — 2`);

    const commonName = (await e2e.prisma.accessGroup.findUniqueOrThrow({ where: { id: commonId } })).name;
    for (const id of commonOthers) {
      const history = await historyOf(id);
      expect(history[0]!.type).toBe('persona.bulkUpdated');
      expect(history[0]!.accessGroupBefore).toBe(commonName);
      expect(history[0]!.accessGroupAfter).toBe(nightName);
    }
    for (const id of [...commonGuards, ...guestGuards]) {
      expect((await historyOf(id)).some((entry) => entry.type === 'persona.bulkUpdated')).toBe(false);
    }
  });

  it('данные изменились после предпросмотра — отказ, ничего не записано', async () => {
    const departmentId = await createDepartment(unique('Изменённые'));
    const targetId = await createGroup(unique('Цель'));
    const first = await createPersona('Жаров', { departmentId });
    const second = await createPersona('Зуев', { departmentId });
    const third = await createPersona('Иванов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const seen = await preview(conditions, operation);
    expect(seen.affectedCount).toBe(3);

    const moved = await admin.put(`/personas/${first}`, personaPayload('Жаров', { departmentId, accessGroupId: targetId }));
    expect(moved.status).toBe(200);

    const countsBefore = await writeCounts();
    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('persona.bulkSelectionChanged');
    expect(res.body.params).toMatchObject({ count: 2 });

    expect((await personaRow(second)).accessGroupId).toBe(defaultGroupId);
    expect((await personaRow(third)).accessGroupId).toBe(defaultGroupId);
    expect(await writeCounts()).toEqual(countsBefore);
  });

  it('новый подходящий сотрудник после предпросмотра — отказ', async () => {
    const departmentId = await createDepartment(unique('Новенькие'));
    const targetId = await createGroup(unique('Цель'));
    await createPersona('Карпов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const seen = await preview(conditions, operation);
    expect(seen.affectedCount).toBe(1);

    const newcomer = await createPersona('Лаптев', { departmentId });

    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('persona.bulkSelectionChanged');
    expect(res.body.params).toMatchObject({ count: 2 });
    expect((await personaRow(newcomer)).accessGroupId).toBe(defaultGroupId);
  });

  it('дата из предпросмотра', async () => {
    const departmentId = await createDepartment(unique('Сроки'));
    const targetId = await createGroup(unique('Цель'));
    const yesterday = shiftDate(-1);
    const expired = await createPersona('Макаров', { departmentId, validUntil: yesterday });

    const conditions: BulkCondition[] = [
      inDepartment(departmentId),
      { join: 'and', negate: false, field: 'validity', statuses: ['expired'] },
    ];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const seen = await preview(conditions, operation);
    expect(seen.affectedCount).toBe(1);

    // Накануне срок ещё действовал — отбор пуст, отпечаток другой.
    const dayBefore = await applyUpdate(conditions, operation, { ...seen, today: yesterday });
    expect(dayBefore.status).toBe(409);
    expect(dayBefore.body.code).toBe('persona.bulkSelectionChanged');
    expect(dayBefore.body.params).toMatchObject({ count: 0 });

    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(1);
    expect((await personaRow(expired)).accessGroupId).toBe(targetId);
  });

  it('конфликт срока — отказ', async () => {
    const departmentId = await createDepartment(unique('Конфликт'));
    const late = await createPersona('Никитин', { departmentId, validFrom: '2031-01-01' });
    await createPersona('Осипов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = {
      kind: 'validity',
      validFrom: { mode: 'keep' },
      validUntil: { mode: 'set', date: '2030-12-31' },
    };
    const seen = await preview(conditions, operation);
    expect(seen.conflictCount).toBe(1);

    const countsBefore = await writeCounts();
    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('persona.bulkValidityConflict');
    expect(res.body.params).toMatchObject({ count: 1, fio: 'Никитин Иван', personaId: late });
    expect(await writeCounts()).toEqual(countsBefore);
  });

  it('уже с целевым значением — не трогаются', async () => {
    const departmentId = await createDepartment(unique('Целевые'));
    const targetId = await createGroup(unique('Цель'));
    const already = await createPersona('Павлов', { departmentId, accessGroupId: targetId });
    const other = await createPersona('Рябов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const seen = await preview(conditions, operation);
    expect(seen.unchangedCount).toBe(1);

    const alreadyBefore = await personaRow(already);
    const otherBefore = await personaRow(other);

    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(1);

    expect((await personaRow(already)).updatedAt).toEqual(alreadyBefore.updatedAt);
    expect((await historyOf(already)).some((entry) => entry.type === 'persona.bulkUpdated')).toBe(false);
    // updateMany обновляет @updatedAt у тех, кого меняет (ловушка шага 76).
    expect((await personaRow(other)).updatedAt.getTime()).toBeGreaterThan(otherBefore.updatedAt.getTime());
  });

  it('затрагивать некого — ни события, ни истории', async () => {
    const departmentId = await createDepartment(unique('Некого'));
    const targetId = await createGroup(unique('Цель'));
    await createPersona('Савин', { departmentId, accessGroupId: targetId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const seen = await preview(conditions, operation);
    expect(seen.affectedCount).toBe(0);

    const countsBefore = await writeCounts();
    const res = await applyUpdate(conditions, operation, seen);
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(0);
    expect(await writeCounts()).toEqual(countsBefore);
  });

  describe('каждая операция — значения в БД и changes в истории', () => {
    async function applyTo(personaId: string, departmentId: string, operation: BulkOperation) {
      const conditions = [inDepartment(departmentId)];
      const seen = await preview(conditions, operation);
      const res = await applyUpdate(conditions, operation, seen);
      expect(res.status).toBe(200);
      expect(res.body.affectedCount).toBe(1);
      const [entry] = await historyOf(personaId);
      expect(entry!.type).toBe('persona.bulkUpdated');
      const [event] = await e2e.prisma.event.findMany({ orderBy: { id: 'desc' }, take: 1 });
      return { entry: entry!, event: event!, row: await personaRow(personaId) };
    }

    it('подразделение', async () => {
      const departmentId = await createDepartment(unique('Откуда'));
      const plantName = unique('Завод');
      const plantId = await createDepartment(plantName);
      const workshopName = unique('Цех');
      const workshopId = await createDepartment(workshopName, plantId);
      const id = await createPersona('Тихонов', { departmentId });
      const fromName = (await e2e.prisma.department.findUniqueOrThrow({ where: { id: departmentId } })).name;

      const { entry, event, row } = await applyTo(id, departmentId, { kind: 'department', departmentId: workshopId });
      expect(row.departmentId).toBe(workshopId);
      expect(entry.departmentBefore).toBe(fromName);
      expect(entry.departmentAfter).toBe(`${plantName} / ${workshopName}`);
      expect(event.summary).toBe(`Перевод в подразделение «${plantName} / ${workshopName}»: изменено сотрудников — 1`);
      expect(event.departmentId).toBe(workshopId);
    });

    it('должность', async () => {
      const departmentId = await createDepartment(unique('Должности'));
      const positionName = unique('Кладовщик');
      const positionId = await createPosition(positionName);
      const id = await createPersona('Уткин', { departmentId });

      const { entry, event, row } = await applyTo(id, departmentId, { kind: 'position', positionId });
      expect(row.positionId).toBe(positionId);
      expect(entry.positionBefore).toBeNull();
      expect(entry.positionAfter).toBe(positionName);
      expect(event.summary).toBe(`Смена должности на «${positionName}»: изменено сотрудников — 1`);
      expect(event.entityId).toBe(positionId);
    });

    it('снять должность', async () => {
      const departmentId = await createDepartment(unique('Без должности'));
      const positionName = unique('Водитель');
      const positionId = await createPosition(positionName);
      const id = await createPersona('Фомин', { departmentId, positionId });

      const { entry, event, row } = await applyTo(id, departmentId, { kind: 'position', positionId: null });
      expect(row.positionId).toBeNull();
      expect(entry.positionBefore).toBe(positionName);
      expect(entry.positionAfter).toBeNull();
      expect(event.summary).toBe('Снятие должности: изменено сотрудников — 1');
      expect(event.entityId).toBeNull();
    });

    it('срок: keep + set', async () => {
      const departmentId = await createDepartment(unique('Срок set'));
      const id = await createPersona('Харитонов', { departmentId, validFrom: '2020-01-01' });

      const { entry, event, row } = await applyTo(id, departmentId, {
        kind: 'validity',
        validFrom: { mode: 'keep' },
        validUntil: { mode: 'set', date: '2035-06-30' },
      });
      expect(fromDbDate(row.validFrom)).toBe('2020-01-01');
      expect(fromDbDate(row.validUntil)).toBe('2035-06-30');
      expect(entry.validFromBefore).toBeNull();
      expect(entry.validFromAfter).toBeNull();
      expect(entry.validUntilBefore).toBeNull();
      expect(fromDbDate(entry.validUntilAfter)).toBe('2035-06-30');
      expect(event.summary).toBe('Изменение срока доступа: изменено сотрудников — 1');
    });

    it('срок: clear + keep', async () => {
      const departmentId = await createDepartment(unique('Срок clear'));
      const id = await createPersona('Цыганов', { departmentId, validFrom: '2020-01-01', validUntil: '2035-01-01' });

      const { entry, row } = await applyTo(id, departmentId, {
        kind: 'validity',
        validFrom: { mode: 'clear' },
        validUntil: { mode: 'keep' },
      });
      expect(row.validFrom).toBeNull();
      expect(fromDbDate(row.validUntil)).toBe('2035-01-01');
      expect(fromDbDate(entry.validFromBefore)).toBe('2020-01-01');
      expect(entry.validFromAfter).toBeNull();
      expect(entry.validUntilBefore).toBeNull();
      expect(entry.validUntilAfter).toBeNull();
    });
  });

  it('удаление пачкой отзывает пропуска', async () => {
    const departmentId = await createDepartment(unique('Увольнение'));
    const outsiderDepartmentId = await createDepartment(unique('Остаются'));
    const first = await createPersona('Чернов', { departmentId });
    const second = await createPersona('Шубин', { departmentId });
    const outsider = await createPersona('Щукин', { departmentId: outsiderDepartmentId });

    for (const [personaId, number] of [
      [first, '7600000001'],
      [first, '7600000002'],
      [second, '7600000003'],
    ] as const) {
      expect((await admin.post(`/personas/${personaId}/cards`, { number })).status).toBe(201);
    }
    expect((await admin.post(`/personas/${first}/plates`, { number: 'а076аа77' })).status).toBe(201);
    expect((await admin.put(`/personas/${first}/pin`, { pin: '760076' })).status).toBe(204);
    // Фото — напрямую в БД: файл удаление не трогает, а превью и хранилище тесту не нужны.
    await e2e.prisma.personaPhoto.create({
      data: {
        personaId: first,
        sha256: 'a'.repeat(64),
        mimeType: 'image/jpeg',
        sizeBytes: 100,
        width: 10,
        height: 10,
        hasPreview: false,
      },
    });

    const conditions = [inDepartment(departmentId)];
    const seen = await preview(conditions, { kind: 'delete' });
    expect(seen.revoked).toEqual({ cards: 3, plates: 1, pins: 1 });

    const eventsBefore = await e2e.prisma.event.findMany({ select: { id: true } });
    const res = await applyDelete(conditions, seen);
    expect(res.status).toBe(200);
    expect(res.body.affectedCount).toBe(2);

    for (const id of [first, second]) {
      expect((await personaRow(id)).deletedAt).not.toBeNull();
      expect(await e2e.prisma.personaCard.count({ where: { personaId: id } })).toBe(0);
      expect(await e2e.prisma.personaPlate.count({ where: { personaId: id } })).toBe(0);
      expect(await e2e.prisma.personaPin.count({ where: { personaId: id } })).toBe(0);
    }
    expect((await personaRow(outsider)).deletedAt).toBeNull();
    expect(await e2e.prisma.personaPhoto.count({ where: { personaId: first } })).toBe(1);

    const newEvents = await e2e.prisma.event.findMany({
      where: { id: { notIn: eventsBefore.map((event) => event.id) } },
    });
    expect(newEvents.map((event) => event.type)).toEqual(['persona.bulkDeleted']);
    expect(newEvents[0]!.affectedCount).toBe(2);
    expect(newEvents[0]!.summary).toBe(
      'Массовое удаление: удалено сотрудников — 2, отозвано карт — 3, автономеров — 1, пин-кодов — 1',
    );

    // Номера освободились — их можно выдать другому.
    const reissued = await admin.post<PersonaCardInfo>(`/personas/${outsider}/cards`, { number: '7600000001' });
    expect(reissued.status).toBe(201);
    expect((await admin.post(`/personas/${outsider}/plates`, { number: 'а076аа77' })).status).toBe(201);

    // Новые сверху: удаление — над своими отзывами.
    const firstHistory = await historyOf(first);
    expect(firstHistory.slice(0, 5).map((entry) => entry.type)).toEqual([
      'persona.bulkDeleted',
      'persona.pinCleared',
      'persona.plateRevoked',
      'persona.cardRevoked',
      'persona.cardRevoked',
    ]);
    expect(firstHistory[2]!.identifierValue).toBe('а076аа77');
    expect(
      firstHistory
        .slice(3, 5)
        .map((entry) => entry.identifierValue)
        .sort(),
    ).toEqual(['7600000001', '7600000002']);

    const secondHistory = await historyOf(second);
    expect(secondHistory.slice(0, 2).map((entry) => entry.type)).toEqual(['persona.bulkDeleted', 'persona.cardRevoked']);
  });

  it('при удалении пачкой пин не попадает в историю', async () => {
    const departmentId = await createDepartment(unique('Пины'));
    const ids = [await createPersona('Юдин', { departmentId }), await createPersona('Яшин', { departmentId })];
    expect((await admin.put(`/personas/${ids[0]}/pin`, { pin: '613527' })).status).toBe(204);
    expect((await admin.put(`/personas/${ids[1]}/pin`, { pin: '827364' })).status).toBe(204);

    const conditions = [inDepartment(departmentId)];
    const seen = await preview(conditions, { kind: 'delete' });
    expect((await applyDelete(conditions, seen)).status).toBe(200);

    const rows = await e2e.prisma.$queryRaw<Array<{ identifier_value: string | null }>>`
      SELECT identifier_value FROM persona_changes
      WHERE persona_id = ANY(${ids}::uuid[]) AND type = 'persona.pinCleared'`;
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.identifier_value).toBeNull();

    const event = await e2e.prisma.event.findFirstOrThrow({ where: { type: 'persona.bulkDeleted' }, orderBy: { id: 'desc' } });
    expect(event.summary).not.toContain('613527');
    expect(event.summary).not.toContain('827364');
  });

  it('удалить пачкой без права на удаление нельзя', async () => {
    const departmentId = await createDepartment(unique('Права'));
    const targetId = await createGroup(unique('Цель'));
    const id = await createPersona('Абрамов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const operation: BulkOperation = { kind: 'accessGroup', accessGroupId: targetId };
    const bulkOnly = await e2e.operator(['personas.bulk']);
    const withoutBulk = await e2e.operator(['personas.update', 'personas.delete']);

    const seenDelete = await preview(conditions, { kind: 'delete' });
    expect((await applyDelete(conditions, seenDelete, bulkOnly)).status).toBe(403);
    expect((await applyDelete(conditions, seenDelete, withoutBulk)).status).toBe(403);
    expect((await personaRow(id)).deletedAt).toBeNull();

    const seenUpdate = await preview(conditions, operation);
    expect((await applyUpdate(conditions, operation, seenUpdate, withoutBulk)).status).toBe(403);
    expect((await applyUpdate(conditions, operation, seenUpdate, bulkOnly)).status).toBe(200);
  });

  it('пересекающиеся массовые операции не блокируют друг друга намертво', async () => {
    const shared = await createDepartment(unique('Общий набор'));
    const onlyA = await createDepartment(unique('Только A'));
    const onlyB = await createDepartment(unique('Только B'));
    const targetA = await createGroup(unique('Цель A'));
    const positionB = await createPosition(unique('Должность B'));

    for (const letter of [...'абвгдежзиклмнопрстуф']) {
      await createPersona(`Общий${letter}`, { departmentId: shared });
      await createPersona(`Первый${letter}`, { departmentId: onlyA });
      await createPersona(`Второй${letter}`, { departmentId: onlyB });
    }

    const conditionsA: BulkCondition[] = [
      { join: 'and', negate: false, field: 'department', ids: [shared, onlyA], withDescendants: false },
    ];
    const conditionsB: BulkCondition[] = [
      { join: 'and', negate: false, field: 'department', ids: [shared, onlyB], withDescendants: false },
    ];
    const operationA: BulkOperation = { kind: 'accessGroup', accessGroupId: targetA };
    const operationB: BulkOperation = { kind: 'position', positionId: positionB };
    const seenA = await preview(conditionsA, operationA);
    const seenB = await preview(conditionsB, operationB);

    const results = await Promise.allSettled([
      applyUpdate(conditionsA, operationA, seenA),
      applyUpdate(conditionsB, operationB, seenB),
    ]);

    for (const result of results) {
      expect(result.status).toBe('fulfilled');
      if (result.status !== 'fulfilled') continue;
      expect([200, 409]).toContain(result.value.status);
      if (result.value.status === 409) expect(result.value.body.code).toBe('persona.bulkSelectionChanged');
    }
    const statuses = results.map((result) => (result.status === 'fulfilled' ? result.value.status : 0));
    expect(statuses).toContain(200);
  });

  it('одиночная выдача карты во время удаления пачкой не оставляет карту удалённому', async () => {
    const departmentId = await createDepartment(unique('Гонка'));
    const id = await createPersona('Борисов', { departmentId });

    const conditions = [inDepartment(departmentId)];
    const seen = await preview(conditions, { kind: 'delete' });

    const [issued, removed] = await Promise.all([
      admin.post(`/personas/${id}/cards`, { number: '7699999999' }),
      applyDelete(conditions, seen),
    ]);

    expect(removed.status).toBe(200);
    // Выдача успела раньше блокировки — карту отозвало удаление; позже — сотрудника уже нет.
    expect([201, 404]).toContain(issued.status);
    expect((await personaRow(id)).deletedAt).not.toBeNull();
    expect(await e2e.prisma.personaCard.count({ where: { personaId: id } })).toBe(0);
  });
});
