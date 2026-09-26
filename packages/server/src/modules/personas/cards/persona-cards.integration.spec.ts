import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  assignCardSchema,
  isAppException,
  normalizePersonaName,
  personaListQuerySchema,
  type AssignCardDto,
} from '@reflex/shared';
import type { PrismaClient, User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectAppException } from '../../../testing/expect-app-exception';
import { AccessGroupsRepository } from '../../access-groups/access-groups.repository';
import { AuditWriter } from '../../audit/audit.writer';
import { PasswordService } from '../../auth/password.service';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PositionsRepository } from '../../positions/positions.repository';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonaHistoryRepository } from '../history/persona-history.repository';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonaLabelsLoader } from '../history/persona-labels';
import { PersonasRepository } from '../personas.repository';
import { PersonasService } from '../personas.service';
import { PersonaPinsRepository } from '../pin/persona-pins.repository';
import { PersonaPlatesRepository } from '../plates/persona-plates.repository';
import { PersonaCardsRepository } from './persona-cards.repository';
import { PersonaCardsService } from './persona-cards.service';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Шаг 65: карты доступа на реальной БД. Лимит и уникальность держит
 * база — поэтому проверяются и прямые вставки в обход сервиса, и
 * параллельные выдачи.
 */
describe('Карты доступа — правила целостности', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let cards: PersonaCardsService;
  let personas: PersonasService;
  let actor: User;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-cards');
    prisma = database.prisma;

    const outbox: OutboxPoker = { poke: () => undefined };
    const domainEvents = new DomainEventsService();
    const personasRepository = new PersonasRepository();
    const cardsRepository = new PersonaCardsRepository();
    const departments = new DepartmentsRepository();

    cards = new PersonaCardsService(
      prisma as never,
      personasRepository,
      cardsRepository,
      new AuditWriter(),
      new PersonaHistoryWriter(),
      domainEvents,
      outbox,
    );
    personas = new PersonasService(
      prisma as never,
      personasRepository,
      departments,
      new AccessGroupsRepository(),
      new PositionsRepository(),
      new PersonaFilterService(departments),
      cardsRepository,
      new PersonaPlatesRepository(),
      new PersonaPinsRepository(),
      new AuditWriter(),
      new PersonaHistoryWriter(),
      new PersonaHistoryRepository(),
      new PersonaLabelsLoader(departments, new PositionsRepository(), new AccessGroupsRepository()),
      domainEvents,
      outbox,
    );

    actor = await prisma.user.create({
      data: {
        login: `actor-persona-cards-${Date.now()}`,
        passwordHash: await new PasswordService().hash('Passw0rd!'),
        displayName: 'Тестовый актёр',
        isActive: true,
        isSuperadmin: true,
      },
    });
    departmentId = (await prisma.department.create({ data: { name: 'Отдел' } })).id;
    accessGroupId = (await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } })).id;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.persona.deleteMany(); // карты уходят каскадом
  });

  let counter = 0;

  async function persona(lastName = 'Иванов'): Promise<string> {
    counter += 1;
    const name = { lastName, firstName: 'Иван', middleName: `Иванович${'А'.repeat(counter)}` };
    const created = await prisma.persona.create({
      data: { ...name, searchName: normalizePersonaName(name), departmentId, accessGroupId },
    });
    return created.id;
  }

  function card(number: string): AssignCardDto {
    return assignCardSchema.parse({ number });
  }

  async function assignMany(personaId: string, numbers: string[]): Promise<void> {
    for (const number of numbers) await cards.assign(personaId, card(number), actor);
  }

  it('шестая карта отклоняется', async () => {
    const id = await persona();
    await assignMany(id, ['1001', '1002', '1003', '1004', '1005']);

    await expectAppException(cards.assign(id, card('1006'), actor), 'persona.cardLimit');
    expect(await prisma.personaCard.count({ where: { personaId: id } })).toBe(5);
  });

  it('БД не допускает шестой слот', async () => {
    const id = await persona();

    await expectRejects(async () => {
      await prisma.personaCard.create({ data: { personaId: id, slot: 6, number: '2006' } });
    });

    await prisma.personaCard.create({ data: { personaId: id, slot: 1, number: '2001' } });
    await expectRejects(async () => {
      await prisma.personaCard.create({ data: { personaId: id, slot: 1, number: '2002' } });
    });
  });

  it('БД не допускает номер не из цифр', async () => {
    const id = await persona();
    await expectRejects(async () => {
      await prisma.personaCard.create({ data: { personaId: id, slot: 1, number: '12A' } });
    });
  });

  it('карта уникальна глобально', async () => {
    const owner = await persona('Первов');
    const other = await persona('Второв');
    await cards.assign(owner, card('3001'), actor);

    try {
      await cards.assign(other, card('3001'), actor);
      throw new Error('expected persona.cardTaken');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (!isAppException(error)) return;
      expect(error.code).toBe('persona.cardTaken');
      expect(error.params?.personaId).toBe(owner);
      expect(error.params?.cardNo).toBe('3001');
      expect(error.fieldErrors?.number).toBeDefined();
    }
  });

  it('повторная выдача той же карты тому же сотруднику — cardTaken с ним же', async () => {
    const id = await persona();
    await cards.assign(id, card('3101'), actor);

    try {
      await cards.assign(id, card('3101'), actor);
      throw new Error('expected persona.cardTaken');
    } catch (error) {
      expect(isAppException(error) && error.code).toBe('persona.cardTaken');
      expect(isAppException(error) && error.params?.personaId).toBe(id);
    }
  });

  it('параллельная выдача двух карт сотруднику с четырьмя картами — ровно одна успешна', async () => {
    const id = await persona();
    await assignMany(id, ['4001', '4002', '4003', '4004']);

    const results = await Promise.allSettled([
      cards.assign(id, card('4005'), actor),
      cards.assign(id, card('4006'), actor),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ code: 'persona.cardLimit' });
    expect(await prisma.personaCard.count({ where: { personaId: id } })).toBe(5);
  });

  it('параллельная выдача одной карты двум сотрудникам — у второго cardTaken с владельцем', async () => {
    const first = await persona('Первов');
    const second = await persona('Второв');

    const results = await Promise.allSettled([
      cards.assign(first, card('5001'), actor),
      cards.assign(second, card('5001'), actor),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);

    const owner = await prisma.personaCard.findUniqueOrThrow({ where: { number: '5001' } });
    expect(rejected[0]!.reason).toMatchObject({
      code: 'persona.cardTaken',
      params: { personaId: owner.personaId, cardNo: '5001' },
    });
  });

  it('ведущие нули значимы', async () => {
    const first = await persona('Первов');
    const second = await persona('Второв');

    await cards.assign(first, card('0012345678'), actor);
    await cards.assign(second, card('12345678'), actor);

    const stored = await prisma.personaCard.findMany({ orderBy: { number: 'asc' } });
    expect(stored.map((c) => [c.number, c.personaId])).toEqual([
      ['0012345678', first],
      ['12345678', second],
    ]);
  });

  it('пробелы в номере убираются', async () => {
    const id = await persona();
    const created = await cards.assign(id, card('0012 345 678'), actor);
    expect(created.number).toBe('0012345678');
  });

  it('отзыв освобождает слот', async () => {
    const id = await persona();
    await assignMany(id, ['6001', '6002', '6003', '6004', '6005']);
    const third = await prisma.personaCard.findUniqueOrThrow({ where: { number: '6003' } });

    await cards.revoke(id, third.id, actor);
    await cards.assign(id, card('6006'), actor);

    const reused = await prisma.personaCard.findUniqueOrThrow({ where: { number: '6006' } });
    expect(reused.slot).toBe(third.slot);

    const revoked = await prisma.event.findFirst({ where: { type: 'persona.cardRevoked', personaId: id } });
    expect(revoked).not.toBeNull();
  });

  it('удаление сотрудника отзывает его карты', async () => {
    const leaver = await persona('Уволенный');
    const newcomer = await persona('Новичок');
    await assignMany(leaver, ['7001', '7002']);

    await personas.remove(leaver, actor);

    expect(await prisma.personaCard.count({ where: { personaId: leaver } })).toBe(0);
    await cards.assign(newcomer, card('7001'), actor);

    const events = await prisma.event.findMany({
      where: { personaId: leaver, type: { in: ['persona.cardRevoked', 'persona.deleted'] } },
      orderBy: { occurredAt: 'asc' },
    });
    expect(events.filter((e) => e.type === 'persona.cardRevoked')).toHaveLength(2);
    expect(events.some((e) => e.type === 'persona.deleted')).toBe(true);
  });

  it('нельзя отозвать карту через чужого сотрудника', async () => {
    const owner = await persona('Первов');
    const stranger = await persona('Второв');
    const created = await cards.assign(owner, card('8001'), actor);

    await expectAppException(cards.revoke(stranger, created.id, actor), 'common.notFound');
    expect(await prisma.personaCard.count({ where: { id: created.id } })).toBe(1);
  });

  it('выдача удалённому сотруднику — 404', async () => {
    const id = await persona();
    await personas.remove(id, actor);

    await expectAppException(cards.assign(id, card('9001'), actor), 'common.notFound');
  });

  it('поиск по части номера карты находит сотрудника', async () => {
    const id = await persona('Картин');
    await persona('Безкартин');
    await cards.assign(id, card('0099887766'), actor);

    const page = await personas.list(personaListQuerySchema.parse({ q: '9887' }));
    expect(page.items.map((item) => item.id)).toEqual([id]);
    expect(page.items[0]!.cardNumbers).toEqual(['0099887766']);
  });

  it('детали сотрудника отдают карты по возрастанию slot', async () => {
    const id = await persona();
    await assignMany(id, ['1101', '1102']);

    const detail = await personas.get(id);
    expect(detail.cards.map((c) => c.number)).toEqual(['1101', '1102']);
  });
});
