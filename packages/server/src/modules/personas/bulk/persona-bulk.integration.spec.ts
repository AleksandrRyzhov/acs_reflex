import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  AppException,
  BULK_MAX_PERSONAS,
  localDateString,
  NO_POSITION,
  normalizePersonaName,
  type BulkCondition,
  type BulkOperation,
  type PersonaFilter,
} from '@reflex/shared';
import type { AccessGroup, Department, Position, PrismaClient } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { toDbDate } from '../../../common/time/date-only';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { AccessGroupsRepository } from '../../access-groups/access-groups.repository';
import { AuditWriter } from '../../audit/audit.writer';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PositionsRepository } from '../../positions/positions.repository';
import { PersonaCardsRepository } from '../cards/persona-cards.repository';
import { PersonaHistoryRepository } from '../history/persona-history.repository';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonaLabelsLoader } from '../history/persona-labels';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonasRepository } from '../personas.repository';
import { PersonasService } from '../personas.service';
import { PersonaPinsRepository } from '../pin/persona-pins.repository';
import { PersonaPlatesRepository } from '../plates/persona-plates.repository';
import { PersonaBulkPlanner } from './persona-bulk.planner';
import { PersonaBulkService } from './persona-bulk.service';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Шаг 75: отбор и план массовой операции на реальной БД. Каждое правило —
 * отдельный именованный тест. Главный — «отбор совпадает с фильтром списка»:
 * оператор проверяет условие в списке и ждёт от операции тех же людей.
 */
describe('Массовые операции: отбор и предпросмотр — на реальной БД', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let filters: PersonaFilterService;
  let planner: PersonaBulkPlanner;
  let bulk: PersonaBulkService;
  let personas: PersonasService;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-bulk');
    prisma = database.prisma;

    const departments = new DepartmentsRepository();
    const positions = new PositionsRepository();
    const accessGroups = new AccessGroupsRepository();
    const repository = new PersonasRepository();
    const labels = new PersonaLabelsLoader(departments, positions, accessGroups);
    filters = new PersonaFilterService(departments);
    planner = new PersonaBulkPlanner(repository, departments, positions, accessGroups, labels);
    const outbox: OutboxPoker = { poke: () => undefined };
    bulk = new PersonaBulkService(
      prisma as never,
      filters,
      planner,
      repository,
      new PersonaCardsRepository(),
      new PersonaPlatesRepository(),
      new PersonaPinsRepository(),
      new AuditWriter(),
      new PersonaHistoryWriter(),
      new DomainEventsService(),
      outbox,
    );

    personas = new PersonasService(
      prisma as never,
      repository,
      departments,
      accessGroups,
      positions,
      filters,
      new PersonaCardsRepository(),
      new PersonaPlatesRepository(),
      new PersonaPinsRepository(),
      new AuditWriter(),
      new PersonaHistoryWriter(),
      new PersonaHistoryRepository(),
      labels,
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

  /** Omit по каждому варианту union отдельно — обычный Omit потерял бы поля вариантов. */
  type ConditionInput = BulkCondition extends infer C
    ? C extends BulkCondition
      ? Omit<C, 'join' | 'negate'> & Partial<Pick<C, 'join' | 'negate'>>
      : never
    : never;

  function cond(condition: ConditionInput): BulkCondition {
    return { join: 'and', negate: false, ...condition } as BulkCondition;
  }

  /** Удаление затрагивает всех подошедших — так план отдаёт весь отбор. */
  const DELETE: BulkOperation = { kind: 'delete' };

  async function planFor(conditions: BulkCondition[], operation: BulkOperation = DELETE, today = localDateString(new Date())) {
    const where = await filters.toBulkWhere(prisma as never, conditions, today);
    return planner.plan(prisma as never, where, operation);
  }

  async function selected(conditions: BulkCondition[], today?: string): Promise<Set<string>> {
    const plan = await planFor(conditions, DELETE, today);
    return new Set(plan.affected.map((item) => item.persona.id));
  }

  it('«И» связывает сильнее «ИЛИ»', async () => {
    const groupA = await accessGroup();
    const groupB = await accessGroup();
    const depB = await department();
    const depOther = await department();
    const posC = await position();

    // A — группа A, B — подразделение B, C — должность C.
    const aAndB = await persona({ department: depB, accessGroup: groupA });
    // Только C: подходит под «(A и B) или C», но не под «A и (B или C)».
    const onlyC = await persona({ department: depOther, accessGroup: groupB, position: posC });
    await persona({ department: depOther, accessGroup: groupA });

    const conditions = [
      cond({ field: 'accessGroup', ids: [groupA.id] }),
      cond({ field: 'department', ids: [depB.id], withDescendants: false }),
      cond({ join: 'or', field: 'position', ids: [posC.id] }),
    ];

    expect(await selected(conditions)).toEqual(new Set([aAndB, onlyC]));
  });

  it('отбор массовой операции совпадает с фильтром списка', async () => {
    const groupA = await accessGroup();
    const groupB = await accessGroup();
    const root = await department();
    const child = await department(root);
    const outside = await department();
    const guard = await position();
    const accountant = await position();

    // Даты далеко от сегодняшней: список считает срок на настоящее «сегодня».
    const shapes: Array<Omit<PersonaOptions, 'lastName'>> = [
      { department: root, accessGroup: groupA, position: guard },
      { department: child, accessGroup: groupA, position: null, validUntil: '2020-01-01' },
      { department: child, accessGroup: groupB, position: accountant, validFrom: '2037-01-01' },
      { department: outside, accessGroup: groupB, position: null },
      { department: outside, accessGroup: groupA, position: guard, validFrom: '2020-01-01', validUntil: '2037-12-31' },
      { department: root, accessGroup: groupB, position: accountant, validUntil: '2020-06-01' },
    ];
    for (const shape of shapes) await persona({ ...shape, lastName: unique('Петров') });
    await persona({ department: root, accessGroup: groupA, position: null, deleted: true });

    const cases: Array<{ condition: BulkCondition; filter: PersonaFilter }> = [];
    for (const negate of [false, true]) {
      const mode = negate ? 'exclude' : 'include';
      cases.push(
        {
          condition: cond({ negate, field: 'accessGroup', ids: [groupA.id] }),
          filter: { accessGroups: { mode, ids: [groupA.id] } },
        },
        {
          condition: cond({ negate, field: 'department', ids: [root.id], withDescendants: true }),
          filter: { departments: { mode, ids: [root.id], withDescendants: true } },
        },
        {
          condition: cond({ negate, field: 'department', ids: [root.id], withDescendants: false }),
          filter: { departments: { mode, ids: [root.id], withDescendants: false } },
        },
        {
          condition: cond({ negate, field: 'position', ids: [guard.id] }),
          filter: { positions: { mode, ids: [guard.id] } },
        },
        {
          condition: cond({ negate, field: 'position', ids: [NO_POSITION, accountant.id] }),
          filter: { positions: { mode, ids: [NO_POSITION, accountant.id] } },
        },
      );
    }
    cases.push(
      { condition: cond({ field: 'validity', statuses: ['expired'] }), filter: { validity: ['expired'] } },
      { condition: cond({ negate: true, field: 'validity', statuses: ['expired'] }), filter: { validity: ['active', 'pending'] } },
      { condition: cond({ negate: true, field: 'validity', statuses: ['active'] }), filter: { validity: ['pending', 'expired'] } },
    );

    for (const { condition, filter } of cases) {
      const page = await personas.list({ q: undefined, field: 'any', page: 1, pageSize: 100, sort: 'fio', order: 'asc', filter });
      expect(page.total).toBeLessThan(100);
      const fromList = new Set(page.items.map((item) => item.id));
      expect({ condition, ids: await selected([condition]) }).toEqual({ condition, ids: fromList });
    }
  });

  it('«у кого не должность X» включает сотрудников без должности', async () => {
    const dep = await department();
    const group = await accessGroup();
    const guard = await position();
    const accountant = await position();

    await persona({ department: dep, accessGroup: group, position: guard });
    const other = await persona({ department: dep, accessGroup: group, position: accountant });
    const noPosition = await persona({ department: dep, accessGroup: group, position: null });

    expect(await selected([cond({ negate: true, field: 'position', ids: [guard.id] })])).toEqual(
      new Set([other, noPosition]),
    );
  });

  it('отрицание подразделения с вложенными исключает всё поддерево', async () => {
    const group = await accessGroup();
    const root = await department();
    const child = await department(root);
    const grandchild = await department(child);
    const outside = await department();

    await persona({ department: root, accessGroup: group });
    await persona({ department: child, accessGroup: group });
    await persona({ department: grandchild, accessGroup: group });
    const kept = await persona({ department: outside, accessGroup: group });

    expect(
      await selected([cond({ negate: true, field: 'department', ids: [root.id], withDescendants: true })]),
    ).toEqual(new Set([kept]));
  });

  it('«у кого срок не истёк» — действующие и ещё не начавшиеся, на переданную дату', async () => {
    const dep = await department();
    const group = await accessGroup();
    // Не сегодняшняя дата: условие обязано считаться на переданное `today`.
    const today = '2030-06-15';

    const untilToday = await persona({ department: dep, accessGroup: group, validUntil: '2030-06-15' });
    await persona({ department: dep, accessGroup: group, validUntil: '2030-06-14' });
    const fromTomorrow = await persona({ department: dep, accessGroup: group, validFrom: '2030-06-16' });
    const unlimited = await persona({ department: dep, accessGroup: group });

    expect(await selected([cond({ negate: true, field: 'validity', statuses: ['expired'] })], today)).toEqual(
      new Set([untilToday, fromTomorrow, unlimited]),
    );
  });

  it('сотрудник с целевым значением не затрагивается', async () => {
    const dep = await department();
    const target = await accessGroup();
    const other = await accessGroup();

    const already = await persona({ department: dep, accessGroup: target });
    const moved = await persona({ department: dep, accessGroup: other });

    const preview = await bulk.preview({
      conditions: [cond({ field: 'department', ids: [dep.id], withDescendants: false })],
      operation: { kind: 'accessGroup', accessGroupId: target.id },
    });

    expect(preview.matchedCount).toBe(2);
    expect(preview.affectedCount).toBe(1);
    expect(preview.unchangedCount).toBe(1);
    expect(preview.sample.map((item) => item.id)).toEqual([moved]);
    expect(preview.sample.some((item) => item.id === already)).toBe(false);
    expect(preview.sample[0]!.changes).toEqual([{ field: 'accessGroup', before: other.name, after: target.name }]);
    expect(preview.revoked).toBeNull();
  });

  it('удалённые не попадают в отбор', async () => {
    const dep = await department();
    const group = await accessGroup();
    const kept = await persona({ department: dep, accessGroup: group });
    await persona({ department: dep, accessGroup: group, deleted: true });

    const plan = await planFor([cond({ field: 'accessGroup', ids: [group.id] })]);
    expect(plan.matched).toBe(1);
    expect(plan.affected.map((item) => item.persona.id)).toEqual([kept]);
  });

  it('конфликт срока не попадает в затрагиваемых', async () => {
    const dep = await department();
    const group = await accessGroup();
    const conflicting = await persona({ department: dep, accessGroup: group, validFrom: '2026-06-01' });
    const fine = await persona({ department: dep, accessGroup: group });

    const preview = await bulk.preview({
      conditions: [cond({ field: 'accessGroup', ids: [group.id] })],
      operation: { kind: 'validity', validFrom: { mode: 'keep' }, validUntil: { mode: 'set', date: '2026-05-01' } },
    });

    expect(preview.conflictCount).toBe(1);
    expect(preview.conflictSample).toEqual([
      { id: conflicting, fio: 'Иванов Иван Иванович', validFrom: '2026-06-01', validUntil: '2026-05-01' },
    ]);
    expect(preview.affectedCount).toBe(1);
    expect(preview.sample.map((item) => item.id)).toEqual([fine]);
  });

  it('предпросмотр удаления считает отзываемые пропуска', async () => {
    const dep = await department();
    const group = await accessGroup();
    const otherGroup = await accessGroup();
    const first = await persona({ department: dep, accessGroup: group });
    const second = await persona({ department: dep, accessGroup: group });
    // Не подходит под условие — его пропуска не считаются.
    const outsider = await persona({ department: dep, accessGroup: otherGroup });

    const card = (personaId: string, slot: number) =>
      prisma.personaCard.create({ data: { personaId, slot, number: String(1000 + counter++) } });
    const plate = (personaId: string, slot: number) => {
      const number = `A${100 + counter++}BC`;
      return prisma.personaPlate.create({ data: { personaId, slot, number, originalNumber: number } });
    };
    const pin = (personaId: string) =>
      prisma.personaPin.create({
        data: {
          personaId,
          cipherNonce: randomBytes(12),
          cipherText: randomBytes(4),
          cipherTag: randomBytes(16),
          keyId: 'test',
          lookupHmac: randomUUID(),
        },
      });

    await card(first, 1);
    await card(first, 2);
    await card(second, 1);
    await plate(second, 1);
    await pin(first);
    await card(outsider, 1);
    await plate(outsider, 1);
    await pin(outsider);

    const preview = await bulk.preview({
      conditions: [cond({ field: 'accessGroup', ids: [group.id] })],
      operation: { kind: 'delete' },
    });

    expect(preview.affectedCount).toBe(2);
    expect(preview.revoked).toEqual({ cards: 3, plates: 1, pins: 1 });
    expect(preview.sample.every((item) => item.changes.length === 0)).toBe(true);
  });

  it('отпечаток меняется вместе с составом', async () => {
    const dep = await department();
    const group = await accessGroup();
    const target = await accessGroup();
    const affected = await persona({ department: dep, accessGroup: group });

    const request = {
      conditions: [cond({ field: 'accessGroup', ids: [group.id] })],
      operation: { kind: 'accessGroup', accessGroupId: target.id } as const,
    };
    const initial = await bulk.preview(request);

    // Поле, которого операция не касается, — отпечаток прежний.
    await prisma.persona.update({ where: { id: affected }, data: { phone: '+375 29 000-00-00' } });
    expect((await bulk.preview(request)).fingerprint).toBe(initial.fingerprint);

    await persona({ department: dep, accessGroup: group });
    expect((await bulk.preview(request)).fingerprint).not.toBe(initial.fingerprint);
  });

  it('несуществующая целевая группа — persona.referenceNotFound на operation.accessGroupId', async () => {
    const dep = await department();
    const group = await accessGroup();
    await persona({ department: dep, accessGroup: group });

    const error = await bulk
      .preview({
        conditions: [cond({ field: 'accessGroup', ids: [group.id] })],
        operation: { kind: 'accessGroup', accessGroupId: '00000000-0000-4000-8000-000000000000' },
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe('persona.referenceNotFound');
    expect(Object.keys((error as AppException).fieldErrors ?? {})).toEqual(['operation.accessGroupId']);
  });

  it(`больше ${BULK_MAX_PERSONAS} — отказ`, async () => {
    const dep = await department();
    const group = await accessGroup();

    const TOTAL = BULK_MAX_PERSONAS + 1;
    const BATCH = 500;
    for (let batchStart = 0; batchStart < TOTAL; batchStart += BATCH) {
      const rows = Array.from({ length: Math.min(BATCH, TOTAL - batchStart) }, (_, i) => {
        const name = { lastName: `Фамилия${batchStart + i}`, firstName: 'Имя', middleName: null };
        return {
          id: randomUUID(),
          ...name,
          searchName: normalizePersonaName(name),
          departmentId: dep.id,
          accessGroupId: group.id,
        };
      });
      await prisma.persona.createMany({ data: rows });
    }

    const error = await bulk
      .preview({ conditions: [cond({ field: 'accessGroup', ids: [group.id] })], operation: { kind: 'delete' } })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe('persona.bulkTooLarge');
    expect((error as AppException).params).toEqual({ count: TOTAL, max: BULK_MAX_PERSONAS });
  }, 60_000);

  // Шаг 76: адаптер мог не принять массив параметром — проверяется запросом, а не чтением кода.
  it('lockManyByIds держит строки до конца транзакции, удалённых не трогает', async () => {
    const dep = await department();
    const group = await accessGroup();
    const first = await persona({ department: dep, accessGroup: group, lastName: 'Альфа' });
    const second = await persona({ department: dep, accessGroup: group, lastName: 'Бета' });
    const deleted = await persona({ department: dep, accessGroup: group, lastName: 'Гамма', deleted: true });

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));

    const holder = prisma.$transaction(async (tx) => {
      await new PersonasRepository().lockManyByIds(tx as never, [second, first, deleted]);
      signalLocked();
      await released;
    });
    await locked;

    const probe = (id: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM personas WHERE id = ${id}::uuid FOR UPDATE NOWAIT`;
      });

    try {
      await expectRejects(() => probe(first));
      await expectRejects(() => probe(second));
      await probe(deleted);
    } finally {
      release();
      await holder;
    }
    await probe(first);
  });
});
