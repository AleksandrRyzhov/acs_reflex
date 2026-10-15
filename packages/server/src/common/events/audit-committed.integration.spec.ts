import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { normalizePersonaName, type BulkCondition } from '@reflex/shared';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { AccessGroupsRepository } from '../../modules/access-groups/access-groups.repository';
import { AuditWriter } from '../../modules/audit/audit.writer';
import { DepartmentsRepository } from '../../modules/departments/departments.repository';
import { syncSignalOf } from '../../modules/devices/sync/sync-scope';
import { PersonaBulkPlanner } from '../../modules/personas/bulk/persona-bulk.planner';
import { PersonaBulkService } from '../../modules/personas/bulk/persona-bulk.service';
import { PersonaCardsRepository } from '../../modules/personas/cards/persona-cards.repository';
import { PersonaHistoryWriter } from '../../modules/personas/history/persona-history.writer';
import { PersonaLabelsLoader } from '../../modules/personas/history/persona-labels';
import { PersonaFilterService } from '../../modules/personas/persona-filter.service';
import { PersonasRepository } from '../../modules/personas/personas.repository';
import { PersonaPinsRepository } from '../../modules/personas/pin/persona-pins.repository';
import { PersonaPlatesRepository } from '../../modules/personas/plates/persona-plates.repository';
import { PositionsRepository } from '../../modules/positions/positions.repository';
import type { AuditCommittedEntry } from './audit-committed';
import { DomainEventsService } from './domain-events.service';
import type { OutboxPoker } from './outbox-poker';
import { withDomainEvents } from './with-domain-events';

/**
 * Step 109 (ADR-0020): AuditWriter collects what it wrote into the
 * transaction, withDomainEvents emits it as one `audit.committed` after the
 * commit. On a real database — the rollback has to be a real one.
 */
describe('audit.committed', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let events: DomainEventsService;
  let received: (readonly AuditCommittedEntry[])[];
  const audit = new AuditWriter();
  const outbox: OutboxPoker = { poke: () => undefined };
  let actor: User;
  const PERSONA_1 = randomUUID();
  const PERSONA_2 = randomUUID();
  const GROUP_1 = randomUUID();
  const A = randomUUID();
  const B = randomUUID();

  beforeAll(async () => {
    database = await createIsolatedPrisma('audit-committed');
    prisma = database.prisma;
    events = new DomainEventsService();
    received = [];
    events.on('audit.committed', ({ entries }) => received.push(entries));
    actor = await prisma.user.create({
      data: { login: 'operator', passwordHash: 'x', displayName: 'Оператор', isActive: true },
    });
    // The journal's columns reference real rows.
    const department = await prisma.department.create({ data: { name: 'Отдел журнала', depth: 0 } });
    await prisma.accessGroup.create({ data: { id: GROUP_1, name: 'Группа журнала', slot: 2 } });
    for (const id of [PERSONA_1, PERSONA_2, A, B]) {
      const name = { lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович' };
      await prisma.persona.create({
        data: { id, ...name, searchName: normalizePersonaName(name), departmentId: department.id, accessGroupId: GROUP_1 },
      });
    }
  });

  afterAll(async () => {
    await database?.close();
  });

  function take(): (readonly AuditCommittedEntry[])[] {
    return received.splice(0);
  }

  /** Без ключа строки журнала (шаг 168): сравнивается то, что сказано о сущностях. */
  function withoutKeys(batches: (readonly AuditCommittedEntry[])[]) {
    return batches.map((entries) => entries.map(({ eventKey: _eventKey, ...entry }) => entry));
  }

  it('после коммита — одно событие со всеми записями транзакции, по порядку и с идентификаторами', async () => {
    take();
    await withDomainEvents(prisma as never, events, outbox, async (tx) => {
      await audit.write(tx, {
        type: 'persona.cardAssigned',
        actor,
        target: { persona: { id: PERSONA_1, fio: 'Иванов Иван Иванович' } },
        params: { fio: 'Иванов Иван Иванович', cardNo: '1' },
      });
      await audit.write(tx, {
        type: 'accessGroup.updated',
        actor,
        target: { accessGroup: { id: GROUP_1, name: 'Группа' } },
        params: { name: 'Группа' },
      });
      return { result: undefined };
    });

    expect(withoutKeys(take())).toEqual([
      [
        { type: 'persona.cardAssigned', personaId: PERSONA_1, accessGroupId: null, deviceId: null, scheduleId: null },
        { type: 'accessGroup.updated', personaId: null, accessGroupId: GROUP_1, deviceId: null, scheduleId: null },
      ],
    ]);
  });

  it('откат транзакции — ничего', async () => {
    take();
    await expectRejects(() =>
      withDomainEvents(prisma as never, events, outbox, async (tx) => {
        await audit.write(tx, {
          type: 'persona.pinCleared',
          actor,
          target: { persona: { id: PERSONA_2, fio: 'Петров Пётр Петрович' } },
          params: { fio: 'Петров Пётр Петрович' },
        });
        throw new Error('business operation failed after the journal entry');
      }),
    );

    expect(withoutKeys(take())).toEqual([]);
  });

  it('транзакция без записей аудита события не даёт', async () => {
    take();
    await withDomainEvents(prisma as never, events, outbox, async () => ({ result: undefined }));
    expect(withoutKeys(take())).toEqual([]);
  });

  it('параллельные транзакции не смешивают записи', async () => {
    take();
    const write = (personaId: string) =>
      withDomainEvents(prisma as never, events, outbox, async (tx) => {
        await audit.write(tx, {
          type: 'persona.updated',
          actor,
          target: { persona: { id: personaId, fio: 'Сидоров Сидор Сидорович' } },
          params: { fio: 'Сидоров Сидор Сидорович' },
        });
        // Both transactions are open at once while the other writes.
        await new Promise((resolve) => setTimeout(resolve, 20));
        await audit.write(tx, {
          type: 'persona.photoChanged',
          actor,
          target: { persona: { id: personaId, fio: 'Сидоров Сидор Сидорович' } },
          params: { fio: 'Сидоров Сидор Сидорович' },
        });
        return { result: undefined };
      });
    await Promise.all([write(A), write(B)]);

    const batches = take().map((entries) => entries.map((entry) => entry.personaId));
    expect(batches).toHaveLength(2);
    expect(batches).toContainEqual([A, A]);
    expect(batches).toContainEqual([B, B]);
  });

  it('массовая операция — одна запись без сотрудников, область «все устройства»', async () => {
    const departments = new DepartmentsRepository();
    const positions = new PositionsRepository();
    const accessGroups = new AccessGroupsRepository();
    const personas = new PersonasRepository();
    const filters = new PersonaFilterService(departments);
    const planner = new PersonaBulkPlanner(
      personas,
      departments,
      positions,
      accessGroups,
      new PersonaLabelsLoader(departments, positions, accessGroups),
    );
    const bulk = new PersonaBulkService(
      prisma as never,
      filters,
      planner,
      personas,
      new PersonaCardsRepository(),
      new PersonaPlatesRepository(),
      new PersonaPinsRepository(),
      audit,
      new PersonaHistoryWriter(),
      events,
      outbox,
    );

    const department = await prisma.department.create({ data: { name: 'Отдел', depth: 0 } });
    const group = await prisma.accessGroup.create({ data: { name: 'Группа массовой', slot: 1 } });
    for (const lastName of ['Первый', 'Второй', 'Третий']) {
      const name = { lastName, firstName: 'Иван', middleName: 'Иванович' };
      await prisma.persona.create({
        data: { ...name, searchName: normalizePersonaName(name), departmentId: department.id, accessGroupId: group.id },
      });
    }
    const conditions: BulkCondition[] = [{ join: 'and', negate: false, field: 'accessGroup', ids: [group.id] }];
    const preview = await bulk.preview({ conditions, operation: { kind: 'delete' } });

    take();
    const result = await bulk.applyDelete({ conditions, today: preview.today, fingerprint: preview.fingerprint }, actor);

    expect(result.affectedCount).toBe(3);
    const batches = take();
    expect(withoutKeys(batches)).toEqual([
      [{ type: 'persona.bulkDeleted', personaId: null, accessGroupId: null, deviceId: null, scheduleId: null }],
    ]);
    expect(syncSignalOf(batches[0]!).all).toBe(true);
  });
});
