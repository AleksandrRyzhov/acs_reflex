import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { normalizePersonaName, PERSONA_HISTORY_PAGE_SIZE, type PersonaFieldChange } from '@reflex/shared';
import type { PrismaClient, User } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { PasswordService } from '../../auth/password.service';
import { PersonasRepository } from '../personas.repository';
import { PersonaHistoryRepository } from './persona-history.repository';
import { PersonaHistoryService } from './persona-history.service';
import { PersonaHistoryWriter, type PersonaHistoryInput } from './persona-history.writer';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Шаг 71: история изменений сотрудника на реальной БД — запись и чтение
 * сходятся, CHECK держат пин-код и номер идентификатора, порядок — по id.
 */
describe('История изменений сотрудника — правила целостности', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let writer: PersonaHistoryWriter;
  let service: PersonaHistoryService;
  let personasRepository: PersonasRepository;
  let actor: User;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-history');
    prisma = database.prisma;

    writer = new PersonaHistoryWriter();
    personasRepository = new PersonasRepository();
    service = new PersonaHistoryService(prisma as never, personasRepository, new PersonaHistoryRepository());

    actor = await createUser('actor');
    departmentId = (await prisma.department.create({ data: { name: 'Отдел' } })).id;
    accessGroupId = (await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } })).id;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.persona.deleteMany(); // история уходит каскадом
  });

  let counter = 0;

  async function createUser(prefix: string): Promise<User> {
    counter += 1;
    return prisma.user.create({
      data: {
        login: `${prefix}-persona-history-${counter}`,
        passwordHash: await new PasswordService().hash('Passw0rd!'),
        displayName: `Оператор ${counter}`,
        isActive: true,
      },
    });
  }

  async function persona(): Promise<string> {
    counter += 1;
    const name = { lastName: 'Иванов', firstName: 'Иван', middleName: `Иванович${'А'.repeat(counter)}` };
    const created = await prisma.persona.create({
      data: { ...name, searchName: normalizePersonaName(name), departmentId, accessGroupId },
    });
    return created.id;
  }

  function write(input: PersonaHistoryInput): Promise<void> {
    return prisma.$transaction((tx) => writer.write(tx, input));
  }

  /** N записей «примечание: → i» — по примечанию видно, какая это запись. */
  function noteInputs(personaId: string, count: number): PersonaHistoryInput[] {
    return Array.from({ length: count }, (_, i) => ({
      personaId,
      type: 'persona.updated' as const,
      actor,
      changes: [{ field: 'note' as const, before: null, after: String(i) }],
    }));
  }

  it('запись истории читается так же, как записана', async () => {
    const id = await persona();
    const changes: PersonaFieldChange[] = [
      { field: 'lastName', before: 'Иванов', after: 'Петров' },
      { field: 'firstName', before: 'Иван', after: 'Пётр' },
      { field: 'middleName', before: 'Иванович', after: null },
      { field: 'personnelNumber', before: null, after: 'Т-001' },
      { field: 'department', before: 'Завод / Цех 1', after: 'Завод / Цех 1 / Склад' },
      { field: 'position', before: null, after: 'Кладовщик' },
      { field: 'accessGroup', before: 'Общая', after: 'Ночная смена' },
      { field: 'phone', before: '+79990000000', after: null },
      { field: 'note', before: null, after: 'Временно' },
      { field: 'validFrom', before: null, after: '2026-01-01' },
      { field: 'validUntil', before: '2026-12-31', after: null },
    ];
    // Порядок записи перемешан: чтение обязано вернуть порядок PERSONA_HISTORY_FIELDS.
    await write({ personaId: id, type: 'persona.updated', actor, changes: [...changes].reverse() });

    const page = await service.page(id);
    expect(page.items).toHaveLength(1);
    const [entry] = page.items;
    expect(entry!.changes).toEqual(changes);
    expect(entry!.type).toBe('persona.updated');
    expect(entry!.title).toBe('Изменение сотрудника');
    expect(entry!.actorUserId).toBe(actor.id);
    expect(entry!.actorNameSnapshot).toBe(actor.displayName);
    expect(entry!.actorLoginSnapshot).toBe(actor.login);
    expect(entry!.identifierValue).toBeNull();
    expect(typeof entry!.id).toBe('string');
  });

  it('у записи о пин-коде не может быть значения', async () => {
    const id = await persona();
    await expectRejects(async () => {
      await prisma.personaChange.create({ data: { personaId: id, type: 'persona.pinSet', identifierValue: '1234' } });
    });

    await prisma.personaChange.create({ data: { personaId: id, type: 'persona.pinSet', identifierValue: null } });
    expect(await prisma.personaChange.count({ where: { personaId: id } })).toBe(1);
  });

  it('запись о карте без номера отклоняется', async () => {
    const id = await persona();
    await expectRejects(async () => {
      await prisma.personaChange.create({ data: { personaId: id, type: 'persona.cardAssigned', identifierValue: null } });
    });
    await expectRejects(async () => {
      await prisma.personaChange.create({ data: { personaId: id, type: 'persona.plateRevoked', identifierValue: null } });
    });

    await prisma.personaChange.create({
      data: { personaId: id, type: 'persona.cardAssigned', identifierValue: '0012345678' },
    });
    expect(await prisma.personaChange.count({ where: { personaId: id } })).toBe(1);
  });

  it('удаление оператора не стирает историю', async () => {
    const id = await persona();
    const operator = await createUser('removed');
    await write({ personaId: id, type: 'persona.cardAssigned', actor: operator, identifierValue: '0012345678' });

    await prisma.user.delete({ where: { id: operator.id } });

    const [entry] = (await service.page(id)).items;
    expect(entry!.actorUserId).toBeNull();
    expect(entry!.actorNameSnapshot).toBe(operator.displayName);
    expect(entry!.actorLoginSnapshot).toBe(operator.login);
    expect(entry!.identifierValue).toBe('0012345678');
  });

  it('порядок записей одной транзакции сохраняется', async () => {
    const id = await persona();
    await prisma.$transaction(async (tx) => {
      for (const input of noteInputs(id, 3)) await writer.write(tx, input);
    });

    // occurredAt у записей одной транзакции может совпасть до миллисекунды —
    // порядок держит только id (см. комментарий к PersonaChange.id).
    const { items } = await service.page(id);
    expect(items.map((item) => item.changes[0]!.after)).toEqual(['2', '1', '0']);
  });

  it('writeMany записывает больше одной пачки', async () => {
    const id = await persona();
    await prisma.$transaction((tx) => writer.writeMany(tx, noteInputs(id, 1200)), { timeout: 30_000 });

    const rows = await prisma.personaChange.findMany({
      where: { personaId: id },
      orderBy: { id: 'asc' },
      select: { noteAfter: true },
    });
    expect(rows).toHaveLength(1200);
    expect(rows.map((row) => row.noteAfter)).toEqual(Array.from({ length: 1200 }, (_, i) => String(i)));
  });

  it('постраничная выдача: 45 записей — страницы 20, 20 и 5 без пересечений', async () => {
    const id = await persona();
    await prisma.$transaction((tx) => writer.writeMany(tx, noteInputs(id, 45)));

    const first = await service.page(id);
    const second = await service.page(id, first.nextCursor!);
    const third = await service.page(id, second.nextCursor!);

    expect(first.items).toHaveLength(PERSONA_HISTORY_PAGE_SIZE);
    expect(second.items).toHaveLength(PERSONA_HISTORY_PAGE_SIZE);
    expect(third.items).toHaveLength(5);
    expect(first.nextCursor).not.toBeNull();
    expect(second.nextCursor).not.toBeNull();
    expect(third.nextCursor).toBeNull();

    const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(45);
    // Сквозной порядок — новые сверху: от «44» до «0».
    expect([...first.items, ...second.items, ...third.items].map((item) => item.changes[0]!.after)).toEqual(
      Array.from({ length: 45 }, (_, i) => String(44 - i)),
    );
  });

  it('existsIncludingDeleted видит мягко удалённого сотрудника, findById — нет', async () => {
    const id = await persona();
    await personasRepository.softDelete(prisma as never, id);

    expect(await personasRepository.existsIncludingDeleted(prisma as never, id)).toBe(true);
    expect(await personasRepository.findById(prisma as never, id)).toBeNull();
    expect(await personasRepository.existsIncludingDeleted(prisma as never, crypto.randomUUID())).toBe(false);
  });
});
