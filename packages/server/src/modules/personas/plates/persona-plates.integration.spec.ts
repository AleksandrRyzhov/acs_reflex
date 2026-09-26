import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  assignPlateSchema,
  isAppException,
  normalizePersonaName,
  personaListQuerySchema,
  type AssignPlateDto,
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
import { PersonaCardsRepository } from '../cards/persona-cards.repository';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonaHistoryRepository } from '../history/persona-history.repository';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonaLabelsLoader } from '../history/persona-labels';
import { PersonasRepository } from '../personas.repository';
import { PersonasService } from '../personas.service';
import { PersonaPinsRepository } from '../pin/persona-pins.repository';
import { PersonaPlatesRepository } from './persona-plates.repository';
import { PersonaPlatesService } from './persona-plates.service';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Шаг 66: автономера на реальной БД. Уникальность — по нормализованной
 * форме, поэтому главные тесты — про двойников кириллица/латиница.
 */
describe('Автономера — правила целостности', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let plates: PersonaPlatesService;
  let personas: PersonasService;
  let actor: User;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-plates');
    prisma = database.prisma;

    const outbox: OutboxPoker = { poke: () => undefined };
    const domainEvents = new DomainEventsService();
    const personasRepository = new PersonasRepository();
    const platesRepository = new PersonaPlatesRepository();
    const departments = new DepartmentsRepository();

    plates = new PersonaPlatesService(
      prisma as never,
      personasRepository,
      platesRepository,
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
      new PersonaCardsRepository(),
      platesRepository,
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
        login: `actor-persona-plates-${Date.now()}`,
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
    await prisma.persona.deleteMany(); // номера уходят каскадом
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

  function plate(number: string): AssignPlateDto {
    return assignPlateSchema.parse({ number });
  }

  it('номер кириллицей и латиницей — один и тот же номер', async () => {
    const owner = await persona('Первов');
    const other = await persona('Второв');
    await plates.assign(owner, plate('А123ВС77'), actor);

    try {
      await plates.assign(other, plate('A123BC77'), actor);
      throw new Error('expected persona.plateTaken');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (!isAppException(error)) return;
      expect(error.code).toBe('persona.plateTaken');
      expect(error.params).toMatchObject({ plateNo: 'A123BC77', personaId: owner });
      expect(error.params?.fio).toContain('Первов');
      expect(error.fieldErrors?.number).toBeDefined();
    }
    expect(await prisma.personaPlate.count({ where: { personaId: other } })).toBe(0);
  });

  it('параллельное закрепление одного номера двум сотрудникам — у второго plateTaken с владельцем', async () => {
    const first = await persona('Первов');
    const second = await persona('Второв');

    const results = await Promise.allSettled([
      plates.assign(first, plate('В777ОР197'), actor),
      plates.assign(second, plate('b777op197'), actor),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);

    const owner = await prisma.personaPlate.findUniqueOrThrow({ where: { number: 'B777OP197' } });
    expect(rejected[0]!.reason).toMatchObject({
      code: 'persona.plateTaken',
      params: { personaId: owner.personaId, plateNo: 'B777OP197' },
    });
  });

  it('исходная форма сохраняется и отдаётся в деталях, в событии — она же', async () => {
    const id = await persona();
    const created = await plates.assign(id, plate('  а 123 вс-77 '), actor);
    expect(created).toMatchObject({ number: 'A123BC77', originalNumber: 'а 123 вс-77' });

    const detail = await personas.get(id);
    expect(detail.plates.map((p) => [p.number, p.originalNumber])).toEqual([['A123BC77', 'а 123 вс-77']]);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'persona.plateAssigned', personaId: id } });
    expect(event.summary).toContain('а 123 вс-77');
  });

  it('поиск кириллицей находит номер, введённый латиницей', async () => {
    const id = await persona('Номеров');
    await persona('Безномеров');
    await plates.assign(id, plate('X456KM99'), actor);

    const page = await personas.list(personaListQuerySchema.parse({ q: 'х456км' }));
    expect(page.items.map((item) => item.id)).toEqual([id]);
    expect(page.items[0]!.plateNumbers).toEqual(['X456KM99']);
  });

  it('поиск латиницей находит номер, введённый кириллицей', async () => {
    const id = await persona('Номеров');
    await persona('Безномеров');
    await plates.assign(id, plate('Е321НТ50'), actor);

    const page = await personas.list(personaListQuerySchema.parse({ q: 'e321ht' }));
    expect(page.items.map((item) => item.id)).toEqual([id]);
  });

  it('шестой номер отклоняется', async () => {
    const id = await persona();
    for (const number of ['А001АА01', 'А002АА01', 'А003АА01', 'А004АА01', 'А005АА01']) {
      await plates.assign(id, plate(number), actor);
    }

    await expectAppException(plates.assign(id, plate('А006АА01'), actor), 'persona.plateLimit');
    expect(await prisma.personaPlate.count({ where: { personaId: id } })).toBe(5);
  });

  it('БД не допускает шестой слот', async () => {
    const id = await persona();

    await expectRejects(async () => {
      await prisma.personaPlate.create({
        data: { personaId: id, slot: 6, number: 'A006AA01', originalNumber: 'A006AA01' },
      });
    });

    await prisma.personaPlate.create({
      data: { personaId: id, slot: 1, number: 'A001AA01', originalNumber: 'A001AA01' },
    });
    await expectRejects(async () => {
      await prisma.personaPlate.create({
        data: { personaId: id, slot: 1, number: 'A002AA01', originalNumber: 'A002AA01' },
      });
    });
  });

  it('БД не допускает номер не в нормальной форме', async () => {
    const id = await persona();
    // Кириллица и строчная латиница: такой номер обошёл бы уникальный индекс двойника.
    for (const number of ['а123', 'А123ВС77', 'a123bc77', 'A1']) {
      await expectRejects(async () => {
        await prisma.personaPlate.create({ data: { personaId: id, slot: 1, number, originalNumber: number } });
      });
    }
  });

  it('удаление сотрудника освобождает его номера', async () => {
    const leaver = await persona('Уволенный');
    const newcomer = await persona('Новичок');
    await plates.assign(leaver, plate('К100КК10'), actor);
    await plates.assign(leaver, plate('К200КК10'), actor);

    await personas.remove(leaver, actor);

    expect(await prisma.personaPlate.count({ where: { personaId: leaver } })).toBe(0);
    await plates.assign(newcomer, plate('K100KK10'), actor);

    const events = await prisma.event.findMany({
      where: { personaId: leaver, type: { in: ['persona.plateRevoked', 'persona.deleted'] } },
    });
    expect(events.filter((e) => e.type === 'persona.plateRevoked')).toHaveLength(2);
    expect(events.some((e) => e.type === 'persona.deleted')).toBe(true);
  });

  it('отзыв освобождает слот и пишет событие', async () => {
    const id = await persona();
    const created = await plates.assign(id, plate('Т500ТТ50'), actor);

    await plates.revoke(id, created.id, actor);

    expect(await prisma.personaPlate.count({ where: { personaId: id } })).toBe(0);
    const revoked = await prisma.event.findFirst({ where: { type: 'persona.plateRevoked', personaId: id } });
    expect(revoked).not.toBeNull();
  });

  it('нельзя открепить номер через чужого сотрудника', async () => {
    const owner = await persona('Первов');
    const stranger = await persona('Второв');
    const created = await plates.assign(owner, plate('У300УУ30'), actor);

    await expectAppException(plates.revoke(stranger, created.id, actor), 'common.notFound');
    expect(await prisma.personaPlate.count({ where: { id: created.id } })).toBe(1);
  });

  it('закрепление за удалённым сотрудником — 404', async () => {
    const id = await persona();
    await personas.remove(id, actor);

    await expectAppException(plates.assign(id, plate('Н400НН40'), actor), 'common.notFound');
  });
});
