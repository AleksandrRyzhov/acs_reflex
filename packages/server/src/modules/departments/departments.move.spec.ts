import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { assertTreeConsistent } from './departments.test-utils';
import { DepartmentsRepository } from './departments.repository';
import { DepartmentsService } from './departments.service';

/**
 * Интеграционные тесты перемещения (шаг 49): реальная БД, Prisma не
 * мокается — проверяются ограничения БД, пересчёт path/depth и блокировка
 * дерева от гонок между двумя операторами.
 */
describe('DepartmentsService.move', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let departmentsService: DepartmentsService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('departments-move');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const repository = new DepartmentsRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    departmentsService = new DepartmentsService(prisma as never, repository, new AuditWriter(), domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-departments-move-${Date.now()}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый актёр',
        isActive: true,
        isSuperadmin: true,
      },
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.department.deleteMany();
  });

  it('нельзя переместить узел в самого себя', async () => {
    const node = await departmentsService.create({ name: `Узел-${Date.now()}`, parentId: null }, actor);

    await expectAppException(
      departmentsService.move(node.id, { parentId: node.id, index: 0 }, actor),
      'department.moveCycle',
    );
  });

  it('нельзя переместить узел в своего потомка (корень под внука)', async () => {
    const root = await departmentsService.create({ name: `Корень-${Date.now()}`, parentId: null }, actor);
    const child = await departmentsService.create({ name: `Ребёнок-${Date.now()}`, parentId: root.id }, actor);
    const grandchild = await departmentsService.create({ name: `Внук-${Date.now()}`, parentId: child.id }, actor);

    await expectAppException(
      departmentsService.move(root.id, { parentId: grandchild.id, index: 0 }, actor),
      'department.moveCycle',
    );

    const rootAfter = await prisma.department.findUniqueOrThrow({ where: { id: root.id } });
    expect(rootAfter.parentId).toBeNull();
    await assertTreeConsistent(prisma);
  });

  it('перенос ветки из трёх уровней под другой корень: path и depth всех потомков пересчитаны', async () => {
    const rootA = await departmentsService.create({ name: `RootA-${Date.now()}`, parentId: null }, actor);
    const branch = await departmentsService.create({ name: `Ветка-${Date.now()}`, parentId: rootA.id }, actor);
    const leaf = await departmentsService.create({ name: `Лист-${Date.now()}`, parentId: branch.id }, actor);
    const rootB = await departmentsService.create({ name: `RootB-${Date.now()}`, parentId: null }, actor);

    await departmentsService.move(branch.id, { parentId: rootB.id, index: 0 }, actor);

    const branchAfter = await prisma.department.findUniqueOrThrow({ where: { id: branch.id } });
    expect(branchAfter.parentId).toBe(rootB.id);
    expect(branchAfter.path).toBe(rootB.id);
    expect(branchAfter.depth).toBe(1);

    const leafAfter = await prisma.department.findUniqueOrThrow({ where: { id: leaf.id } });
    expect(leafAfter.path).toBe(`${rootB.id}/${branch.id}`);
    expect(leafAfter.depth).toBe(2);

    await assertTreeConsistent(prisma);
  });

  it('перенос на верхний уровень: событие department.movedToRoot, path = "" и depth = 0', async () => {
    const root = await departmentsService.create({ name: `Корень2-${Date.now()}`, parentId: null }, actor);
    const child = await departmentsService.create({ name: `Ребёнок2-${Date.now()}`, parentId: root.id }, actor);

    await departmentsService.move(child.id, { parentId: null, index: 0 }, actor);

    const childAfter = await prisma.department.findUniqueOrThrow({ where: { id: child.id } });
    expect(childAfter.parentId).toBeNull();
    expect(childAfter.path).toBe('');
    expect(childAfter.depth).toBe(0);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'department.movedToRoot' } });
    expect(event.departmentId).toBe(child.id);

    await assertTreeConsistent(prisma);
  });

  it('перенос к родителю, у которого уже есть узел с таким именем — department.nameTaken, ничего не изменилось', async () => {
    const rootA = await departmentsService.create({ name: `ИмяA-${Date.now()}`, parentId: null }, actor);
    const rootB = await departmentsService.create({ name: `ИмяB-${Date.now()}`, parentId: null }, actor);
    const clashName = `Конфликт-${Date.now()}`;
    await departmentsService.create({ name: clashName, parentId: rootB.id }, actor);
    const moving = await departmentsService.create({ name: clashName, parentId: rootA.id }, actor);

    await expectAppException(
      departmentsService.move(moving.id, { parentId: rootB.id, index: 0 }, actor),
      'department.nameTaken',
    );

    const movingAfter = await prisma.department.findUniqueOrThrow({ where: { id: moving.id } });
    expect(movingAfter.parentId).toBe(rootA.id);
    await assertTreeConsistent(prisma);
  });

  it('перестановка среди соседей: index 0, середина и больше длины — порядок и sortOrder верны, событие department.updated', async () => {
    const root = await departmentsService.create({ name: `СоседиРодитель-${Date.now()}`, parentId: null }, actor);
    const first = await departmentsService.create({ name: `Первый-${Date.now()}`, parentId: root.id }, actor);
    const second = await departmentsService.create({ name: `Второй-${Date.now()}`, parentId: root.id }, actor);
    const third = await departmentsService.create({ name: `Третий-${Date.now()}`, parentId: root.id }, actor);

    // Третий -> в начало
    await departmentsService.move(third.id, { parentId: root.id, index: 0 }, actor);
    let siblings = await prisma.department.findMany({
      where: { parentId: root.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(siblings.map((s) => s.id)).toEqual([third.id, first.id, second.id]);
    expect(siblings.map((s) => s.sortOrder)).toEqual([0, 1, 2]);

    // Первый -> в середину (index 1)
    await departmentsService.move(first.id, { parentId: root.id, index: 1 }, actor);
    siblings = await prisma.department.findMany({ where: { parentId: root.id }, orderBy: { sortOrder: 'asc' } });
    expect(siblings.map((s) => s.id)).toEqual([third.id, first.id, second.id]);

    // Третий -> дальше длины списка (в конец)
    await departmentsService.move(third.id, { parentId: root.id, index: 100 }, actor);
    siblings = await prisma.department.findMany({ where: { parentId: root.id }, orderBy: { sortOrder: 'asc' } });
    expect(siblings.map((s) => s.id)).toEqual([first.id, second.id, third.id]);
    expect(siblings.map((s) => s.sortOrder)).toEqual([0, 1, 2]);

    const updatedCount = await prisma.event.count({ where: { type: 'department.updated' } });
    expect(updatedCount).toBeGreaterThan(0);

    await assertTreeConsistent(prisma);
  });

  it('перемещение "на то же место" не пишет событие', async () => {
    const root = await departmentsService.create({ name: `НаМесте-${Date.now()}`, parentId: null }, actor);
    const child = await departmentsService.create({ name: `РебёнокНаМесте-${Date.now()}`, parentId: root.id }, actor);

    await departmentsService.move(child.id, { parentId: root.id, index: 0 }, actor);

    const eventsCount = await prisma.event.count({
      where: { type: { in: ['department.updated', 'department.moved', 'department.movedToRoot'] } },
    });
    expect(eventsCount).toBe(0);
  });

  it('встречные перемещения не создают цикл: A под B и B под A одновременно — ровно одна операция успешна', async () => {
    const a = await departmentsService.create({ name: `A-${Date.now()}`, parentId: null }, actor);
    const b = await departmentsService.create({ name: `B-${Date.now()}`, parentId: null }, actor);

    const results = await Promise.allSettled([
      departmentsService.move(a.id, { parentId: b.id, index: 0 }, actor),
      departmentsService.move(b.id, { parentId: a.id, index: 0 }, actor),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const rejection = rejected[0] as PromiseRejectedResult;
    expect(rejection.reason).toMatchObject({ code: 'department.moveCycle' });

    await assertTreeConsistent(prisma);
  });
});
