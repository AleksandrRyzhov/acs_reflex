import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { DepartmentsRepository } from './departments.repository';
import { DepartmentsService } from './departments.service';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * ограничения БД (уникальность имени среди соседей/корней, CHECK на
 * самородительство) и денормализация path/depth.
 */
describe('DepartmentsService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let departmentsService: DepartmentsService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('departments-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const repository = new DepartmentsRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    departmentsService = new DepartmentsService(prisma as never, repository, new AuditWriter(), domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-departments-${Date.now()}`,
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

  it('path и depth потомков: корень, ребёнок, внук', async () => {
    const root = await departmentsService.create({ name: `Корень-${Date.now()}`, parentId: null }, actor);
    expect(root.path).toBe('');
    expect(root.depth).toBe(0);

    const child = await departmentsService.create({ name: `Ребёнок-${Date.now()}`, parentId: root.id }, actor);
    expect(child.path).toBe(root.id);
    expect(child.depth).toBe(1);

    const grandchild = await departmentsService.create({ name: `Внук-${Date.now()}`, parentId: child.id }, actor);
    expect(grandchild.path).toBe(`${root.id}/${child.id}`);
    expect(grandchild.depth).toBe(2);
  });

  it('имя уникально среди соседей', async () => {
    const root = await departmentsService.create({ name: `Родитель-${Date.now()}`, parentId: null }, actor);
    const name = `Бухгалтерия-${Date.now()}`;
    await departmentsService.create({ name, parentId: root.id }, actor);

    await expectAppException(departmentsService.create({ name, parentId: root.id }, actor), 'department.nameTaken');
  });

  it('одинаковые имена у разных родителей разрешены', async () => {
    const rootA = await departmentsService.create({ name: `РодительA-${Date.now()}`, parentId: null }, actor);
    const rootB = await departmentsService.create({ name: `РодительB-${Date.now()}`, parentId: null }, actor);
    const name = `Отдел-${Date.now()}`;

    await departmentsService.create({ name, parentId: rootA.id }, actor);
    const second = await departmentsService.create({ name, parentId: rootB.id }, actor);

    expect(second.name).toBe(name);
  });

  it('имя уникально среди корневых узлов', async () => {
    const name = `Головной офис-${Date.now()}`;
    await departmentsService.create({ name, parentId: null }, actor);

    await expectAppException(departmentsService.create({ name, parentId: null }, actor), 'department.nameTaken');
  });

  it('нельзя удалить подразделение с вложенными', async () => {
    const root = await departmentsService.create({ name: `С детьми-${Date.now()}`, parentId: null }, actor);
    await departmentsService.create({ name: `Дочерний-${Date.now()}`, parentId: root.id }, actor);

    await expectAppException(departmentsService.remove(root.id, actor), 'department.hasChildren');

    const stillThere = await prisma.department.findUnique({ where: { id: root.id } });
    expect(stillThere).not.toBeNull();
  });

  it('удаление листа: событие department.deleted с departmentId = null и снапшотом имени', async () => {
    const name = `Удаляемый-${Date.now()}`;
    const leaf = await departmentsService.create({ name, parentId: null }, actor);

    await departmentsService.remove(leaf.id, actor);

    expect(await prisma.department.findUnique({ where: { id: leaf.id } })).toBeNull();
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'department.deleted' } });
    // onDelete: SetNull на events.departmentId — после удаления строки
    // подразделения ссылка сама обнуляется, снапшот имени остаётся.
    expect(event.departmentId).toBeNull();
    expect(event.departmentNameSnapshot).toBe(name);
  });

  it('подразделение не может быть родителем самому себе — CHECK в БД', async () => {
    const node = await departmentsService.create({ name: `Само-${Date.now()}`, parentId: null }, actor);

    await expectRejects(async () => {
      await prisma.department.update({ where: { id: node.id }, data: { parentId: node.id } });
    });
  });

  it('PUT (rename) не перемещает узел: parentId в теле игнорируется на уровне DTO', async () => {
    const root = await departmentsService.create({ name: `Корень2-${Date.now()}`, parentId: null }, actor);
    const child = await departmentsService.create({ name: `Ребёнок2-${Date.now()}`, parentId: root.id }, actor);

    const newName = `Переименован-${Date.now()}`;
    const renamed = await departmentsService.rename(child.id, { name: newName }, actor);

    expect(renamed.name).toBe(newName);
    expect(renamed.parentId).toBe(root.id);
    expect(renamed.path).toBe(root.id);
  });

  it('переименование без изменений не пишет событие', async () => {
    const name = `Стабильный-${Date.now()}`;
    const node = await departmentsService.create({ name, parentId: null }, actor);

    await departmentsService.rename(node.id, { name }, actor);

    expect(await prisma.event.count({ where: { type: 'department.updated' } })).toBe(0);
  });

  it('несуществующий родитель → department.parentNotFound с fieldErrors.parentId', async () => {
    try {
      await departmentsService.create({ name: `X-${Date.now()}`, parentId: crypto.randomUUID() }, actor);
      throw new Error('ожидалось исключение department.parentNotFound');
    } catch (error) {
      const appError = error as { code?: string; fieldErrors?: Record<string, string> };
      expect(appError.code).toBe('department.parentNotFound');
      expect(appError.fieldErrors?.parentId).toBeTruthy();
    }
  });
});
