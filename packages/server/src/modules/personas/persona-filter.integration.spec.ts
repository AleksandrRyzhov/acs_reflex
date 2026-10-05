import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  NO_POSITION,
  normalizePersonaName,
  normalizeSearchText,
  validityStatus,
  VALIDITY_STATUSES,
  type PersonaFilter,
} from '@reflex/shared';
import type { AccessGroup, Department, Position, PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { toDbDate } from '../../common/time/date-only';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AccessGroupsRepository } from '../access-groups/access-groups.repository';
import { AuditWriter } from '../audit/audit.writer';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PositionsRepository } from '../positions/positions.repository';
import { PersonaCardsRepository } from './cards/persona-cards.repository';
import { PersonaFilterService } from './persona-filter.service';
import { PersonaHistoryRepository } from './history/persona-history.repository';
import { PersonaHistoryWriter } from './history/persona-history.writer';
import { PersonaLabelsLoader } from './history/persona-labels';
import { PersonasRepository } from './personas.repository';
import { PersonasService } from './personas.service';
import { PersonaPinsRepository } from './pin/persona-pins.repository';
import { PersonaPlatesRepository } from './plates/persona-plates.repository';

/**
 * Шаг 63: фильтр сотрудников на реальных данных. Каждое правило —
 * отдельный именованный тест. Выборка идёт через PersonaFilterService +
 * репозиторий — тот же путь, что у списка и массовых операций, включая
 * отсечение мягко удалённых.
 */
describe('Фильтр сотрудников — на реальной БД', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let filters: PersonaFilterService;
  let repository: PersonasRepository;
  let personas: PersonasService;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-filter');
    prisma = database.prisma;

    const departments = new DepartmentsRepository();
    repository = new PersonasRepository();
    filters = new PersonaFilterService(departments);
    const outbox: OutboxPoker = { poke: () => undefined };
    personas = new PersonasService(
      prisma as never,
      repository,
      departments,
      new AccessGroupsRepository(),
      new PositionsRepository(),
      filters,
      new PersonaCardsRepository(),
      new PersonaPlatesRepository(),
      new PersonaPinsRepository(),
      new AuditWriter(),
      new PersonaHistoryWriter(),
      new PersonaHistoryRepository(),
      new PersonaLabelsLoader(departments, new PositionsRepository(), new AccessGroupsRepository()),
      new DomainEventsService(),
      outbox,
    );
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.persona.deleteMany();
    // parent_id — Restrict: сначала разорвать дерево, потом удалять.
    await prisma.department.updateMany({ data: { parentId: null } });
    await prisma.department.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.position.deleteMany();
    nextSlot = 1;
  });

  let counter = 0;
  function unique(prefix: string): string {
    counter += 1;
    return `${prefix}-${counter}`;
  }

  let nextSlot = 1;

  async function department(parent?: Department): Promise<Department> {
    return prisma.department.create({
      data: { name: unique('Отдел'), parentId: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0 },
    });
  }

  async function accessGroup(): Promise<AccessGroup> {
    const slot = nextSlot;
    nextSlot += 1;
    return prisma.accessGroup.create({ data: { name: unique('Группа'), slot } });
  }

  async function position(): Promise<Position> {
    return prisma.position.create({ data: { name: unique('Должность') } });
  }

  interface PersonaOptions {
    department: Department;
    accessGroup: AccessGroup;
    position?: Position | null;
    lastName?: string;
    validFrom?: string | null;
    validUntil?: string | null;
    deleted?: boolean;
  }

  async function persona(options: PersonaOptions): Promise<string> {
    const name = { lastName: options.lastName ?? 'Иванов', firstName: 'Иван', middleName: 'Иванович' };
    const created = await prisma.persona.create({
      data: {
        ...name,
        searchName: normalizePersonaName(name),
        departmentId: options.department.id,
        accessGroupId: options.accessGroup.id,
        positionId: options.position?.id ?? null,
        validFrom: toDbDate(options.validFrom ?? null),
        validUntil: toDbDate(options.validUntil ?? null),
        deletedAt: options.deleted ? new Date() : null,
      },
    });
    return created.id;
  }

  /** id сотрудников, отобранных фильтром, — через тот же путь, что у списка. */
  async function select(filter: PersonaFilter, today?: string): Promise<Set<string>> {
    const where = await filters.toWhere(prisma as never, filter, today);
    const rows = await repository.findPage(prisma as never, { where, orderBy: [{ id: 'asc' }], skip: 0, take: 1000 });
    return new Set(rows.map((row) => row.id));
  }

  it('«должность — не X» включает сотрудников без должности', async () => {
    const dep = await department();
    const group = await accessGroup();
    const guard = await position();
    const accountant = await position();

    await persona({ department: dep, accessGroup: group, position: guard });
    const other = await persona({ department: dep, accessGroup: group, position: accountant });
    const noPosition = await persona({ department: dep, accessGroup: group, position: null });

    const selected = await select({ positions: { mode: 'exclude', ids: [guard.id] } });

    expect(selected).toEqual(new Set([other, noPosition]));
  });

  it('«должность — не указана» находит только сотрудников без должности', async () => {
    const dep = await department();
    const group = await accessGroup();
    const guard = await position();

    await persona({ department: dep, accessGroup: group, position: guard });
    const noPosition = await persona({ department: dep, accessGroup: group, position: null });

    expect(await select({ positions: { mode: 'include', ids: [NO_POSITION] } })).toEqual(new Set([noPosition]));
  });

  it('«должность — ни X, ни не указана» — только с другими должностями', async () => {
    const dep = await department();
    const group = await accessGroup();
    const guard = await position();
    const accountant = await position();

    await persona({ department: dep, accessGroup: group, position: guard });
    const other = await persona({ department: dep, accessGroup: group, position: accountant });
    await persona({ department: dep, accessGroup: group, position: null });

    expect(await select({ positions: { mode: 'exclude', ids: [guard.id, NO_POSITION] } })).toEqual(new Set([other]));
  });

  it('исключение подразделения с вложенными исключает всё поддерево', async () => {
    const group = await accessGroup();
    const root = await department();
    const child = await department(root);
    const grandchild = await department(child);
    const outside = await department();

    await persona({ department: root, accessGroup: group });
    await persona({ department: child, accessGroup: group });
    await persona({ department: grandchild, accessGroup: group });
    const kept = await persona({ department: outside, accessGroup: group });

    const selected = await select({ departments: { mode: 'exclude', ids: [root.id], withDescendants: true } });

    expect(selected).toEqual(new Set([kept]));
  });

  it('включение подразделения без вложенных — только прямые сотрудники', async () => {
    const group = await accessGroup();
    const root = await department();
    const child = await department(root);

    const direct = await persona({ department: root, accessGroup: group });
    await persona({ department: child, accessGroup: group });

    const selected = await select({ departments: { mode: 'include', ids: [root.id], withDescendants: false } });

    expect(selected).toEqual(new Set([direct]));
  });

  it('измерения объединяются по И', async () => {
    const depA = await department();
    const depB = await department();
    const groupA = await accessGroup();
    const groupB = await accessGroup();

    const both = await persona({ department: depA, accessGroup: groupA });
    await persona({ department: depA, accessGroup: groupB });
    await persona({ department: depB, accessGroup: groupA });

    const selected = await select({
      departments: { mode: 'include', ids: [depA.id], withDescendants: false },
      accessGroups: { mode: 'include', ids: [groupA.id] },
    });

    expect(selected).toEqual(new Set([both]));
  });

  it('статус срока на границах', async () => {
    const dep = await department();
    const group = await accessGroup();
    const today = '2026-06-15';

    const untilToday = await persona({ department: dep, accessGroup: group, validUntil: '2026-06-15' });
    const untilYesterday = await persona({ department: dep, accessGroup: group, validUntil: '2026-06-14' });
    const fromTomorrow = await persona({ department: dep, accessGroup: group, validFrom: '2026-06-16' });
    const unlimited = await persona({ department: dep, accessGroup: group });

    expect(await select({ validity: ['active'] }, today)).toEqual(new Set([untilToday, unlimited]));
    expect(await select({ validity: ['expired'] }, today)).toEqual(new Set([untilYesterday]));
    expect(await select({ validity: ['pending'] }, today)).toEqual(new Set([fromTomorrow]));
  });

  it('фильтр по сроку совпадает с validityStatus', async () => {
    const dep = await department();
    const group = await accessGroup();
    const today = '2026-06-15';
    const dates = [null, '2026-06-01', today, '2026-06-30'];

    const expected = new Map<string, Set<string>>(VALIDITY_STATUSES.map((status) => [status, new Set<string>()]));
    for (const validFrom of dates) {
      for (const validUntil of dates) {
        // CHECK valid_from <= valid_until — такие строки в БД не существуют.
        if (validFrom !== null && validUntil !== null && validFrom > validUntil) continue;
        const id = await persona({ department: dep, accessGroup: group, validFrom, validUntil });
        expected.get(validityStatus({ validFrom, validUntil }, today))!.add(id);
      }
    }

    for (const status of VALIDITY_STATUSES) {
      expect(await select({ validity: [status] }, today)).toEqual(expected.get(status)!);
    }
  });

  it('фильтр, поиск, сортировка и постраничный вывод вместе: total совпадает с прямым отбором', async () => {
    const depA = await department();
    const depB = await department();
    const group = await accessGroup();
    const guard = await position();

    for (let i = 0; i < 7; i += 1) {
      await persona({ department: depA, accessGroup: group, lastName: 'Петров', position: i % 2 === 0 ? guard : null });
    }
    await persona({ department: depA, accessGroup: group, lastName: 'Сидоров' });
    await persona({ department: depB, accessGroup: group, lastName: 'Петров' });

    const filter: PersonaFilter = {
      departments: { mode: 'include', ids: [depA.id], withDescendants: false },
      positions: { mode: 'exclude', ids: [guard.id] },
    };
    const page = await personas.list({ q: 'Петров', field: 'any', page: 1, pageSize: 25, sort: 'position', order: 'desc', filter });

    const where = await filters.toWhere(prisma as never, filter);
    const direct = await repository.findPage(prisma as never, {
      where: { AND: [where, { searchName: { contains: normalizeSearchText('Петров') } }] },
      orderBy: [{ id: 'asc' }],
      skip: 0,
      take: 1000,
    });

    expect(direct).toHaveLength(3);
    expect(page.total).toBe(direct.length);
    expect(new Set(page.items.map((item) => item.id))).toEqual(new Set(direct.map((row) => row.id)));

    const secondPage = await personas.list({ q: 'Петров', field: 'any', page: 2, pageSize: 25, sort: 'fio', order: 'asc', filter });
    expect(secondPage.total).toBe(direct.length);
    expect(secondPage.items).toEqual([]);
  });

  it('несуществующий id в фильтре: include — пусто, exclude — все, без ошибки', async () => {
    const dep = await department();
    const group = await accessGroup();
    const first = await persona({ department: dep, accessGroup: group });
    const second = await persona({ department: dep, accessGroup: group });
    const missing = '00000000-0000-4000-8000-000000000000';
    const all = new Set([first, second]);

    expect(await select({ departments: { mode: 'include', ids: [missing], withDescendants: false } })).toEqual(new Set());
    expect(await select({ departments: { mode: 'include', ids: [missing], withDescendants: true } })).toEqual(new Set());
    expect(await select({ departments: { mode: 'exclude', ids: [missing], withDescendants: true } })).toEqual(all);
    expect(await select({ positions: { mode: 'include', ids: [missing] } })).toEqual(new Set());
    expect(await select({ positions: { mode: 'exclude', ids: [missing] } })).toEqual(all);
    expect(await select({ accessGroups: { mode: 'include', ids: [missing] } })).toEqual(new Set());
    expect(await select({ accessGroups: { mode: 'exclude', ids: [missing] } })).toEqual(all);
  });

  it('удалённые сотрудники не попадают в результат ни при каком фильтре', async () => {
    const dep = await department();
    const group = await accessGroup();
    const guard = await position();
    const deleted = await persona({ department: dep, accessGroup: group, position: null, deleted: true });

    const filtersToCheck: PersonaFilter[] = [
      {},
      { departments: { mode: 'include', ids: [dep.id], withDescendants: true } },
      { departments: { mode: 'exclude', ids: [dep.id], withDescendants: false } },
      { positions: { mode: 'include', ids: [NO_POSITION] } },
      { positions: { mode: 'exclude', ids: [guard.id] } },
      { accessGroups: { mode: 'include', ids: [group.id] } },
      { validity: ['active', 'pending', 'expired'] },
    ];

    for (const filter of filtersToCheck) {
      expect((await select(filter)).has(deleted)).toBe(false);
    }
  });
});
