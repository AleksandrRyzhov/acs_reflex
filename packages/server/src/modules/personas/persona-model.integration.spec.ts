import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { normalizePersonaName } from '@reflex/shared';
import type { AccessGroup, Department, Position, PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AccessGroupsRepository } from '../access-groups/access-groups.repository';
import { AccessGroupsService } from '../access-groups/access-groups.service';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { DepartmentsRepository } from '../departments/departments.repository';
import { DepartmentsService } from '../departments/departments.service';
import { DevicesRepository } from '../devices/devices.repository';
import { SchedulesRepository } from '../schedules/schedules.repository';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Интеграционные тесты модели Persona (шаг 57): правила целостности БД,
 * связанные с появлением сотрудников. Сервиса Persona ещё нет (шаг 58) —
 * сотрудники создаются напрямую через Prisma, searchName — через
 * normalizePersonaName из shared, как и требует задание шага.
 */
describe('Persona — правила целостности', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let departmentsService: DepartmentsService;
  let accessGroupsService: AccessGroupsService;
  let actor: User;
  const passwordService = new PasswordService();

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-model');
    prisma = database.prisma;

    const outbox: OutboxPoker = { poke: () => undefined };
    const domainEvents = new DomainEventsService();

    departmentsService = new DepartmentsService(
      prisma as never,
      new DepartmentsRepository(),
      new AuditWriter(),
      domainEvents,
      outbox,
    );
    accessGroupsService = new AccessGroupsService(
      prisma as never,
      new AccessGroupsRepository(),
      new DevicesRepository(),
      new SchedulesRepository(),
      new AuditWriter(),
      domainEvents,
      outbox,
    );

    actor = await prisma.user.create({
      data: {
        login: `actor-persona-model-${Date.now()}`,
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
    await prisma.persona.deleteMany();
    await prisma.department.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.position.deleteMany();
  });

  /** Готовое подразделение и группа доступа — минимальный набор ссылок для персоны. */
  async function createDepartmentAndGroup(): Promise<{ department: Department; accessGroup: AccessGroup }> {
    const department = await departmentsService.create({ name: `Отдел-${Date.now()}-${Math.random()}`, parentId: null }, actor);
    const accessGroup = await accessGroupsService.create(
      { name: `Группа-${Date.now()}-${Math.random()}`, description: null, items: [] },
      actor,
    );
    return {
      department: await prisma.department.findUniqueOrThrow({ where: { id: department.id } }),
      accessGroup: await prisma.accessGroup.findUniqueOrThrow({ where: { id: accessGroup.id } }),
    };
  }

  function personaData(department: Department, accessGroup: AccessGroup, extra?: { positionId?: string | null }) {
    const name = { lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович' };
    return {
      lastName: name.lastName,
      firstName: name.firstName,
      middleName: name.middleName,
      searchName: normalizePersonaName(name),
      departmentId: department.id,
      accessGroupId: accessGroup.id,
      positionId: extra?.positionId,
    };
  }

  it('нельзя удалить подразделение с сотрудниками', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    await prisma.persona.create({ data: personaData(department, accessGroup) });

    await expectAppException(departmentsService.remove(department.id, actor), 'department.hasPersonas');
  });

  it('нельзя удалить подразделение — в том числе с мягко удалёнными сотрудниками', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    await prisma.persona.create({ data: { ...personaData(department, accessGroup), deletedAt: new Date() } });

    await expectAppException(departmentsService.remove(department.id, actor), 'department.hasPersonas');
  });

  it('подразделение с вложенными и сотрудниками — отказ из-за вложенных', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    await prisma.persona.create({ data: personaData(department, accessGroup) });
    await departmentsService.create({ name: `Дочерний-${Date.now()}`, parentId: department.id }, actor);

    // Предварительная проверка детей срабатывает первой — сообщение
    // указывает на настоящую причину, а не на первый попавшийся FK.
    await expectAppException(departmentsService.remove(department.id, actor), 'department.hasChildren');
  });

  it('нельзя удалить группу доступа с сотрудниками', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    await prisma.persona.create({ data: personaData(department, accessGroup) });

    await expectAppException(accessGroupsService.remove(accessGroup.id, actor), 'accessGroup.hasPersonas');
  });

  it('удаление должности обнуляет её у сотрудников — включая удалённых', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    const position = await prisma.position.create({ data: { name: `Должность-${Date.now()}` } });

    const active = await prisma.persona.create({ data: personaData(department, accessGroup, { positionId: position.id }) });
    const deleted = await prisma.persona.create({
      data: { ...personaData(department, accessGroup, { positionId: position.id }), deletedAt: new Date() },
    });

    await prisma.position.delete({ where: { id: position.id } });

    expect((await prisma.persona.findUniqueOrThrow({ where: { id: active.id } })).positionId).toBeNull();
    expect((await prisma.persona.findUniqueOrThrow({ where: { id: deleted.id } })).positionId).toBeNull();
  });

  it('табельный номер уникален среди неудалённых', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    const personnelNumber = `PN-${Date.now()}`;

    await prisma.persona.create({ data: { ...personaData(department, accessGroup), personnelNumber } });

    await expectRejects(async () => {
      await prisma.persona.create({ data: { ...personaData(department, accessGroup), personnelNumber } });
    });
  });

  it('табельный номер удалённого можно выдать новому', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    const personnelNumber = `PN-${Date.now()}`;

    await prisma.persona.create({
      data: { ...personaData(department, accessGroup), personnelNumber, deletedAt: new Date() },
    });

    const reissued = await prisma.persona.create({
      data: { ...personaData(department, accessGroup), personnelNumber },
    });

    expect(reissued.personnelNumber).toBe(personnelNumber);
  });

  it('событие переживает удаление сотрудника', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    const persona = await prisma.persona.create({ data: personaData(department, accessGroup) });

    const event = await prisma.event.create({
      data: {
        type: 'persona.created',
        summary: 'Создан сотрудник Иванов Иван Иванович',
        personaId: persona.id,
        personaNameSnapshot: 'Иванов Иван Иванович',
      },
    });

    // Физическое удаление строки — только в тесте: в коде приложения
    // это делает мягкое удаление (deletedAt), персона не исчезает из БД.
    await prisma.persona.delete({ where: { id: persona.id } });

    const survived = await prisma.event.findUniqueOrThrow({
      where: { occurredAt_id: { occurredAt: event.occurredAt, id: event.id } },
    });
    // FK у журнала нет (ADR-0023, п. 6): ссылка остаётся, имя читается снимком.
    expect(survived.personaId).toBe(persona.id);
    expect(survived.personaNameSnapshot).toBe('Иванов Иван Иванович');
  });

  it('событие ссылается на сотрудника без FK: запись журнала не зависит от наличия строки (ADR-0023, п. 6)', async () => {
    // Приём событий терминала пишет persona_id найденного по номеру сотрудника
    // пачкой; проверка ссылки на каждую строку журнала не нужна и стоила бы записи.
    const personaId = crypto.randomUUID();
    await prisma.event.create({
      data: {
        type: 'persona.created',
        summary: 'Создан сотрудник Пропавший Без Вести',
        personaId,
        personaNameSnapshot: 'Пропавший Без Вести',
      },
    });

    expect(await prisma.event.count({ where: { personaId } })).toBe(1);
  });

  it('событие с personaId вставляется в партицию следующего месяца', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();
    const persona = await prisma.persona.create({ data: personaData(department, accessGroup) });

    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);

    const event = await prisma.event.create({
      data: {
        type: 'persona.created',
        occurredAt: nextMonth,
        summary: 'Создан сотрудник Иванов Иван Иванович',
        personaId: persona.id,
        personaNameSnapshot: 'Иванов Иван Иванович',
      },
    });

    expect(event.personaId).toBe(persona.id);
  });

  it('БД не допускает срок доступа, где начало позже конца', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();

    await expectRejects(async () => {
      await prisma.persona.create({
        data: {
          ...personaData(department, accessGroup),
          validFrom: new Date('2026-12-31'),
          validUntil: new Date('2026-01-01'),
        },
      });
    });
  });

  it('срок доступа: одинаковые даты (один день) и NULL с любой стороны допустимы', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();

    const sameDayPersona = await prisma.persona.create({
      data: { ...personaData(department, accessGroup), validFrom: new Date('2026-06-15'), validUntil: new Date('2026-06-15') },
    });
    expect(sameDayPersona.id).toBeTruthy();

    const noStart = await prisma.persona.create({
      data: { ...personaData(department, accessGroup), validFrom: null, validUntil: new Date('2026-12-31') },
    });
    expect(noStart.id).toBeTruthy();

    const noEnd = await prisma.persona.create({
      data: { ...personaData(department, accessGroup), validFrom: new Date('2026-01-01'), validUntil: null },
    });
    expect(noEnd.id).toBeTruthy();
  });

  it('дата срока хранится без времени', async () => {
    const { department, accessGroup } = await createDepartmentAndGroup();

    const persona = await prisma.persona.create({
      data: { ...personaData(department, accessGroup), validUntil: new Date('2026-12-31T00:00:00Z') },
    });

    expect(persona.validUntil?.toISOString().slice(0, 10)).toBe('2026-12-31');
  });
});
