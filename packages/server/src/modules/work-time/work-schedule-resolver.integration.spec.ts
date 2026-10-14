import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { DepartmentsRepository } from '../departments/departments.repository';
import { PersonasRepository } from '../personas/personas.repository';
import { HolidaysRepository } from './holidays.repository';
import { WorkScheduleAssignmentsRepository } from './work-schedule-assignments.repository';
import { WorkScheduleResolver, type ResolvedDay } from './work-schedule-resolver';
import { WorkSchedulesRepository } from './work-schedules.repository';

const workday = (dayIndex: number, startMinute: number) => ({
  dayIndex,
  isWorking: true,
  startMinute,
  durationMinutes: 540,
  breakMinutes: 60,
});
const dayOff = (dayIndex: number) => ({ dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 });

/**
 * `WorkScheduleResolver` (шаг 150): смены сотрудников на период — график по
 * дате назначения, вверх по дереву подразделений, с праздниками; загрузка
 * фиксированным числом запросов.
 */
describe('WorkScheduleResolver — смены сотрудников на период', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let resolver: WorkScheduleResolver;
  let slot = 0;

  beforeAll(async () => {
    database = await createIsolatedPrisma('work-schedule-resolver');
    prisma = database.prisma;
    resolver = new WorkScheduleResolver(
      new PersonasRepository(),
      new DepartmentsRepository(),
      new WorkScheduleAssignmentsRepository(),
      new WorkSchedulesRepository(),
      new HolidaysRepository(),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  async function weekly(name: string, startMinute: number): Promise<string> {
    const days = [...[1, 2, 3, 4, 5].map((day) => workday(day, startMinute)), dayOff(6), dayOff(7)];
    return (
      await prisma.workSchedule.create({
        data: {
          name,
          kind: 'weekly',
          lateToleranceMinutes: 0,
          earlyToleranceMinutes: 0,
          calculation: 'firstLast',
          respectHolidays: true,
          days: { create: days },
        },
      })
    ).id;
  }

  /** «Сутки через трое» от 16.11.2026; праздники не учитывает — охрана работает и в праздник. */
  async function dayAndThree(name: string): Promise<string> {
    return (
      await prisma.workSchedule.create({
        data: {
          name,
          kind: 'cycle',
          cycleLength: 4,
          cycleAnchor: toDbDate('2026-11-16'),
          lateToleranceMinutes: 0,
          earlyToleranceMinutes: 0,
          calculation: 'firstLast',
          respectHolidays: false,
          days: {
            create: [
              { dayIndex: 1, isWorking: true, startMinute: 480, durationMinutes: 1440, breakMinutes: 0 },
              dayOff(2),
              dayOff(3),
              dayOff(4),
            ],
          },
        },
      })
    ).id;
  }

  async function department(name: string, parentId: string | null = null): Promise<string> {
    return (await prisma.department.create({ data: { name, parentId, depth: parentId ? 1 : 0 } })).id;
  }

  async function accessGroup(): Promise<string> {
    slot += 1;
    return (await prisma.accessGroup.create({ data: { name: `Группа ${slot}`, slot } })).id;
  }

  async function persona(lastName: string, departmentId: string, accessGroupId: string): Promise<string> {
    return (
      await prisma.persona.create({
        data: { lastName, firstName: 'Иван', searchName: `${lastName} иван`, departmentId, accessGroupId },
      })
    ).id;
  }

  const day = (days: readonly ResolvedDay[] | undefined, date: string) => days?.find((candidate) => candidate.date === date);

  it('два подразделения, личное назначение с середины месяца, праздник — дни месяца', async () => {
    const office = await weekly('Офис', 540);
    const warehouse = await weekly('Склад', 480);
    const guard = await dayAndThree('Охрана');
    const group = await accessGroup();

    // «Компания» с офисным графиком; «Отдел» внутри без своего — наследует; «Склад» — свой.
    const companyId = await department('Компания');
    const officeId = await department('Отдел', companyId);
    const warehouseId = await department('Склад');
    const noScheduleId = await department('Без графика');

    await prisma.departmentWorkSchedule.createMany({
      data: [
        { departmentId: companyId, validFrom: toDbDate('2026-01-01'), workScheduleId: office },
        { departmentId: warehouseId, validFrom: toDbDate('2026-01-01'), workScheduleId: warehouse },
      ],
    });
    await prisma.holiday.create({ data: { date: toDbDate('2026-11-04'), kind: 'holiday', name: 'День народного единства' } });

    const clerk = await persona('Конторский', officeId, group);
    const storekeeper = await persona('Складской', warehouseId, group);
    const watchman = await persona('Сторожев', officeId, group);
    const nobody = await persona('Ничейный', noScheduleId, group);
    const fired = await persona('Уволенный', officeId, group);
    await prisma.persona.update({ where: { id: fired }, data: { deletedAt: new Date() } });

    // Сторож — лично «сутки через трое» с 16-го, с 25-го — снова как у подразделения.
    await prisma.personaWorkSchedule.createMany({
      data: [
        { personaId: watchman, validFrom: toDbDate('2026-11-16'), workScheduleId: guard },
        { personaId: watchman, validFrom: toDbDate('2026-11-25'), workScheduleId: null },
      ],
    });

    const unknown = '00000000-0000-4000-8000-000000000000';
    const result = await resolver.resolve(
      prisma as unknown as PrismaLike,
      [clerk, storekeeper, watchman, nobody, fired, unknown],
      '2026-11-01',
      '2026-11-30',
    );

    expect([...result.keys()].sort()).toEqual([clerk, storekeeper, watchman, nobody, fired].sort());
    for (const days of result.values()) expect(days).toHaveLength(30);

    // Сотрудник «Отдела» — график «Компании»: воскресенье, понедельник, праздник в среду.
    const clerkDays = result.get(clerk);
    expect(day(clerkDays, '2026-11-01')).toEqual({
      date: '2026-11-01',
      workScheduleId: office,
      planned: { kind: 'dayOff', date: '2026-11-01' },
    });
    expect(day(clerkDays, '2026-11-02')?.planned).toEqual({
      kind: 'shift',
      date: '2026-11-02',
      startMinute: 540,
      durationMinutes: 540,
      breakMinutes: 60,
    });
    expect(day(clerkDays, '2026-11-04')?.planned).toEqual({ kind: 'holiday', date: '2026-11-04' });

    // Склад — свой график с 8:00, тот же праздник.
    expect(day(result.get(storekeeper), '2026-11-02')).toMatchObject({ workScheduleId: warehouse, planned: { startMinute: 480 } });
    expect(day(result.get(storekeeper), '2026-11-04')?.planned.kind).toBe('holiday');

    // Сторож: до 16-го — офис, 16-го и 20-го — смена цикла, 17-го — выходной цикла, с 25-го — снова офис.
    const watchmanDays = result.get(watchman);
    expect(day(watchmanDays, '2026-11-13')).toMatchObject({ workScheduleId: office, planned: { kind: 'shift', startMinute: 540 } });
    expect(day(watchmanDays, '2026-11-16')).toMatchObject({
      workScheduleId: guard,
      planned: { kind: 'shift', startMinute: 480, durationMinutes: 1440 },
    });
    expect(day(watchmanDays, '2026-11-17')).toMatchObject({ workScheduleId: guard, planned: { kind: 'dayOff' } });
    expect(day(watchmanDays, '2026-11-20')).toMatchObject({ workScheduleId: guard, planned: { kind: 'shift' } });
    expect(day(watchmanDays, '2026-11-24')).toMatchObject({ workScheduleId: guard, planned: { kind: 'shift' } });
    expect(day(watchmanDays, '2026-11-25')).toMatchObject({ workScheduleId: office, planned: { kind: 'shift', startMinute: 540 } });

    // Нет назначения ни у кого в цепочке — без графика каждый день.
    expect(result.get(nobody)?.every((resolved) => resolved.workScheduleId === null)).toBe(true);
    expect(day(result.get(nobody), '2026-11-02')?.planned).toEqual({ kind: 'noSchedule' });

    // Мягко удалённый — тоже есть: отчёт за прошлое показывает и уволенного.
    expect(day(result.get(fired), '2026-11-02')?.workScheduleId).toBe(office);
  });

  it('число запросов не растёт с числом сотрудников', async () => {
    const office = await weekly('Счёт запросов', 540);
    const group = await accessGroup();
    const rootId = await department('Счёт');
    const childId = await department('Счёт: отдел', rootId);
    await prisma.departmentWorkSchedule.create({
      data: { departmentId: rootId, validFrom: toDbDate('2026-01-01'), workScheduleId: office },
    });
    await prisma.holiday.create({ data: { date: toDbDate('2026-12-31'), kind: 'short', name: 'Канун' } });

    await prisma.persona.createMany({
      data: Array.from({ length: 200 }, (_, index) => ({
        lastName: `Счётов${index}`,
        firstName: 'Иван',
        searchName: `счётов${index} иван`,
        departmentId: index % 2 === 0 ? rootId : childId,
        accessGroupId: group,
      })),
    });
    const ids = (await prisma.persona.findMany({ where: { accessGroupId: group }, select: { id: true } })).map(
      (row) => row.id,
    );
    // Половине — личный график с середины месяца.
    await prisma.personaWorkSchedule.createMany({
      data: ids.filter((_, index) => index % 2 === 1).map((personaId) => ({
        personaId,
        validFrom: toDbDate('2026-12-15'),
        workScheduleId: office,
      })),
    });

    let queries = 0;
    const counted = prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          queries += 1;
          return query(args);
        },
      },
    }) as unknown as PrismaLike;

    async function queriesFor(personaIds: readonly string[]): Promise<number> {
      queries = 0;
      const result = await resolver.resolve(counted, personaIds, '2026-12-01', '2026-12-31');
      expect(result.size).toBe(personaIds.length);
      return queries;
    }

    const forTen = await queriesFor(ids.slice(0, 10));
    const forAll = await queriesFor(ids);
    expect(forTen).toBeGreaterThan(0);
    expect(forAll).toBe(forTen);
  });
});
