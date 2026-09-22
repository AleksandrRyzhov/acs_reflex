import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { assertTreeConsistent } from './departments.test-utils';
import { DepartmentsRepository } from './departments.repository';
import { DepartmentsService } from './departments.service';

describe('assertTreeConsistent', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let service: DepartmentsService;
  let actor: User;
  const passwordService = new PasswordService();

  beforeAll(async () => {
    database = await createIsolatedPrisma('departments-tree-consistency');
    prisma = database.prisma;
    const repository = new DepartmentsRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    service = new DepartmentsService(prisma as never, repository, new AuditWriter(), new DomainEventsService(), outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-tree-consistency-${Date.now()}`,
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

  it('проходит после сидирования и нескольких созданий узлов', async () => {
    const root = await service.create({ name: `Корень-${Date.now()}`, parentId: null }, actor);
    const child1 = await service.create({ name: `Ребёнок1-${Date.now()}`, parentId: root.id }, actor);
    await service.create({ name: `Ребёнок2-${Date.now()}`, parentId: root.id }, actor);
    await service.create({ name: `Внук-${Date.now()}`, parentId: child1.id }, actor);

    await assertTreeConsistent(prisma);
  });
});

describe('DepartmentsService.list() — нагрузка', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let service: DepartmentsService;

  beforeAll(async () => {
    database = await createIsolatedPrisma('departments-tree-load');
    prisma = database.prisma;
    const repository = new DepartmentsRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    service = new DepartmentsService(prisma as never, repository, new AuditWriter(), new DomainEventsService(), outbox);

    // 300 узлов, случайное дерево глубиной до 6: каждый следующий узел
    // получает случайного родителя среди уже созданных узлов не глубже
    // 5 уровней (сам он окажется на глубине до 6).
    const created: Array<{ id: string; depth: number; path: string }> = [];
    for (let i = 0; i < 300; i++) {
      const candidates = created.filter((node) => node.depth < 5);
      const parent = candidates.length > 0 && Math.random() > 0.15
        ? candidates[Math.floor(Math.random() * candidates.length)]
        : undefined;

      const path = parent ? (parent.path ? `${parent.path}/${parent.id}` : parent.id) : '';
      const depth = parent ? parent.depth + 1 : 0;

      const department = await prisma.department.create({
        data: { name: `Узел-${i}-${Date.now()}`, parentId: parent?.id ?? null, path, depth },
      });
      created.push({ id: department.id, depth, path });
    }
  }, 60_000);

  afterAll(async () => {
    await database?.close();
  });

  it('медиана пяти прогонов после прогрева — меньше 50 мс', async () => {
    await service.list(); // прогрев

    const durations: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      await service.list();
      durations.push(performance.now() - start);
    }

    durations.sort((a, b) => a - b);
    const median = durations[2]!;

    expect(median).toBeLessThan(50);
  });
});
