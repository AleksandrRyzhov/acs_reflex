import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { normalizePersonaName } from '@reflex/shared';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { PersonasRepository, type CreatePersonaInput } from './personas.repository';

/**
 * Номер сотрудника в терминале (шаг 91): `personas.terminal_no` —
 * employeeNo на устройствах. Правила — stage2-devices.md, «personas.terminal_no».
 */
describe('personas.terminal_no', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const repository = new PersonasRepository();
  let base: Omit<CreatePersonaInput, 'lastName'>;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-terminal-no');
    prisma = database.prisma;
    const department = await prisma.department.create({ data: { name: 'Отдел', parentId: null, depth: 0 } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } });
    base = {
      firstName: 'Иван',
      middleName: null,
      gender: 'male',
      personnelNumber: null,
      departmentId: department.id,
      accessGroupId: accessGroup.id,
      positionId: null,
      phone: null,
      email: null,
      telegram: null,
      note: null,
      validFrom: null,
      validUntil: null,
    };
  });

  afterAll(async () => {
    await database?.close();
  });

  async function createPersona(lastName: string) {
    const data = { ...base, lastName };
    return repository.create(prisma, data, normalizePersonaName(data));
  }

  it('выдаётся последовательностью при создании — снаружи не передаётся', async () => {
    const first = await createPersona('Первый');
    const second = await createPersona('Второй');
    expect(first.terminalNo).toBeGreaterThan(0);
    expect(second.terminalNo).toBeGreaterThan(first.terminalNo);
  });

  it('уникален: второй сотрудник с тем же номером не создаётся', async () => {
    const taken = await createPersona('Занятый');
    const data = { ...base, lastName: 'Дубль' };
    await expectRejects(() =>
      prisma.persona.create({
        data: { ...data, searchName: normalizePersonaName(data), terminalNo: taken.terminalNo },
      }),
    );
  });

  it('не переиспользуется: номер удалённого не достаётся новому сотруднику', async () => {
    const deleted = await createPersona('Удалённый');
    await repository.softDelete(prisma, deleted.id);
    // Даже строка, удалённая физически (в приложении такого нет), не освобождает номер.
    const erased = await createPersona('Стёртый');
    await prisma.persona.delete({ where: { id: erased.id } });

    const next = await createPersona('Новый');
    expect(next.terminalNo).toBeGreaterThan(erased.terminalNo);
    expect(next.terminalNo).not.toBe(deleted.terminalNo);
  });

  it('не меняется при изменении и восстановлении сотрудника', async () => {
    const persona = await createPersona('Неизменный');
    const data = { ...base, lastName: 'Переименованный', personnelNumber: '777' };
    const updated = await repository.update(prisma, persona.id, data, normalizePersonaName(data));
    expect(updated.terminalNo).toBe(persona.terminalNo);

    await repository.softDelete(prisma, persona.id);
    const restored = await repository.restore(prisma, persona.id, { clearPersonnelNumber: false });
    expect(restored.terminalNo).toBe(persona.terminalNo);
  });

  describe('findIdsByTerminalNosIncludingDeleted', () => {
    it('находит пачкой, включая мягко удалённых, — с текущим подразделением и ФИО', async () => {
      const active = await createPersona('Активный');
      const deleted = await createPersona('Ушедший');
      await repository.softDelete(prisma, deleted.id);

      const found = await repository.findIdsByTerminalNosIncludingDeleted(prisma, [
        active.terminalNo,
        deleted.terminalNo,
      ]);
      const name = { firstName: base.firstName, middleName: base.middleName };
      expect(found).toEqual(
        new Map([
          [active.terminalNo, { id: active.id, departmentId: base.departmentId, lastName: 'Активный', ...name }],
          [deleted.terminalNo, { id: deleted.id, departmentId: base.departmentId, lastName: 'Ушедший', ...name }],
        ]),
      );
    });

    it('чужого номера (человек другой программы) в ответе нет; повторы не мешают', async () => {
      const persona = await createPersona('Свой');
      const found = await repository.findIdsByTerminalNosIncludingDeleted(prisma, [
        persona.terminalNo,
        persona.terminalNo,
        2_000_000_000,
      ]);
      expect([...found.keys()]).toEqual([persona.terminalNo]);
      expect(found.get(persona.terminalNo)).toMatchObject({ id: persona.id, departmentId: base.departmentId });
    });

    it('пустой список — без запроса к БД', async () => {
      const found = await repository.findIdsByTerminalNosIncludingDeleted(
        { persona: { findMany: () => Promise.reject(new Error('unexpected query')) } } as never,
        [],
      );
      expect(found.size).toBe(0);
    });
  });
});
