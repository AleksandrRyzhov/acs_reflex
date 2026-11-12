import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { addDays, zonedDateString, zonedInstant } from '@reflex/shared';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { toDbDate } from '../../../common/time/date-only';
import type { PrismaLike } from '../../../database/transaction.types';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { eventsSourceSql } from '../../events/events-source.sql';
import { PersonasRepository } from '../../personas/personas.repository';
import { AbsencesRepository } from '../../work-time/absences.repository';
import { HolidaysRepository } from '../../work-time/holidays.repository';
import { WorkScheduleAssignmentsRepository } from '../../work-time/work-schedule-assignments.repository';
import { WorkScheduleResolver } from '../../work-time/work-schedule-resolver';
import { WorkSchedulesRepository } from '../../work-time/work-schedules.repository';
import { AttendanceLoader } from './attendance-loader';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };

/**
 * `AttendanceLoader` (шаг 154): сотрудники области, смены, отсутствия и проходы
 * одним запросом каждое — и `computeAttendance` в памяти. Период — в следующем
 * месяце: партиции журнала текущего и двух следующих месяцев есть в схеме;
 * «сейчас» — позже периода, чтобы все дни были прошедшими.
 */
describe('AttendanceLoader — расчёт табеля за период', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let loader: AttendanceLoader;
  let groupId: string;
  let serialNo = 0n;

  // Пять дней следующего месяца с 5-го: день до и после периода — тот же месяц.
  const nextMonth = addDays(`${zonedDateString(new Date(), TZ).slice(0, 7)}-28`, 7).slice(0, 7);
  const from = `${nextMonth}-05`;
  const to = `${nextMonth}-09`;
  const now = zonedInstant(`${nextMonth}-25`, 0, TZ);

  beforeAll(async () => {
    database = await createIsolatedPrisma('attendance-loader');
    prisma = database.prisma;
    const personas = new PersonasRepository();
    const workSchedules = new WorkSchedulesRepository();
    loader = new AttendanceLoader(
      personas,
      new WorkScheduleResolver(
        personas,
        new DepartmentsRepository(),
        new WorkScheduleAssignmentsRepository(),
        workSchedules,
        new HolidaysRepository(),
      ),
      workSchedules,
      new AbsencesRepository(),
    );
    groupId = (await prisma.accessGroup.create({ data: { name: 'Табель', slot: 1 } })).id;
  });

  afterAll(async () => {
    await database.close();
  });

  /** График «каждый день»: смена с `startMinute`, длительность `duration`, без перерыва. */
  async function everyDay(name: string, startMinute: number, durationMinutes: number): Promise<string> {
    const days = [1, 2, 3, 4, 5, 6, 7].map((dayIndex) => ({
      dayIndex,
      isWorking: true,
      startMinute,
      durationMinutes,
      breakMinutes: 0,
    }));
    return (
      await prisma.workSchedule.create({
        data: {
          name,
          kind: 'weekly',
          lateToleranceMinutes: 0,
          earlyToleranceMinutes: 0,
          calculation: 'firstLast',
          respectHolidays: false,
          days: { create: days },
        },
      })
    ).id;
  }

  async function department(name: string, workScheduleId: string): Promise<string> {
    const id = (await prisma.department.create({ data: { name, parentId: null, depth: 0 } })).id;
    await prisma.departmentWorkSchedule.create({
      data: { departmentId: id, validFrom: toDbDate(`${nextMonth}-01`), workScheduleId },
    });
    return id;
  }

  async function persona(lastName: string, departmentId: string): Promise<string> {
    return (
      await prisma.persona.create({
        data: { lastName, firstName: 'Иван', searchName: `${lastName} иван`, departmentId, accessGroupId: groupId },
      })
    ).id;
  }

  /** Вход (снаружи → зона 1) или выход (зона 1 → снаружи) в местное время даты. */
  async function move(personaId: string, date: string, minuteOfDay: number, direction: 'in' | 'out'): Promise<void> {
    const occurredAt = zonedInstant(date, minuteOfDay, TZ);
    await prisma.event.createMany({
      data: [
        {
          occurredAt,
          deviceId: crypto.randomUUID(),
          deviceNameSnapshot: 'Проходная',
          serialNo: ++serialNo,
          major: FACE_ACCESS.major,
          minor: FACE_ACCESS.minor,
          kind: isapiEventKind(FACE_ACCESS.major, FACE_ACCESS.minor),
          receivedAt: occurredAt,
          personaId,
          fromTerritoryId: direction === 'in' ? null : 1,
          toTerritoryId: direction === 'in' ? 1 : null,
        },
      ],
    });
  }

  const load = (db: PrismaLike, departmentIds: readonly string[]) =>
    loader.load(db, { personaScope: { departmentIds }, period: { from, to }, now, timeZone: TZ, source: eventsSourceSql(false) });

  it('число запросов не зависит от числа сотрудников', async () => {
    const office = await everyDay('Офис', 540, 540);
    const small = await department('Малый отдел', office);
    const large = await department('Большой отдел', office);
    await persona('Одинцов', small);
    for (let index = 0; index < 30; index++) {
      const id = await persona(`Многов${index}`, large);
      await move(id, from, 535, 'in');
      await move(id, from, 1085, 'out');
    }

    let queries = 0;
    const counted = prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          queries += 1;
          return query(args);
        },
      },
    }) as unknown as PrismaLike;

    queries = 0;
    expect(await load(counted, [small])).toHaveLength(1);
    const forOne = queries;

    queries = 0;
    const many = await load(counted, [large]);
    expect(many).toHaveLength(30);
    expect(queries).toBe(forOne);
    expect(forOne).toBeGreaterThan(0);
    // Расчёт настоящий: 08:55–18:05 первого дня — 9:10.
    expect(many[0]!.days[0]!.workedMinutes).toBe(550);
  });

  it('удалённые не попадают', async () => {
    const office = await everyDay('Офис-2', 540, 540);
    const departmentId = await department('Отдел с уволенным', office);
    const active = await persona('Работающий', departmentId);
    const fired = await persona('Уволенный', departmentId);
    await prisma.persona.update({ where: { id: fired }, data: { deletedAt: new Date() } });

    const byDepartment = await load(prisma, [departmentId]);
    expect(byDepartment.map((item) => item.persona.id)).toEqual([active]);

    // И по явному списку — удалённого нет.
    const byList = await loader.load(prisma, { personaScope: { personaIds: [active, fired] }, period: { from, to }, now, timeZone: TZ, source: eventsSourceSql(false) });
    expect(byList.map((item) => item.persona.id)).toEqual([active]);
  });

  it('проходы с запасом окна: ночная смена последнего дня периода посчитана целиком', async () => {
    const night = await everyDay('Ночь', 20 * 60, 12 * 60);
    const departmentId = await department('Охрана', night);
    const guard = await persona('Ночной', departmentId);

    // Ночь последнего дня: 19:50 → 08:10 следующего дня — выход уже после периода.
    await move(guard, to, 19 * 60 + 50, 'in');
    await move(guard, addDays(to, 1), 8 * 60 + 10, 'out');
    // Ночь накануне периода: утренний выход первого дня — не проход первого дня.
    await move(guard, addDays(from, -1), 19 * 60 + 55, 'in');
    await move(guard, from, 8 * 60 + 5, 'out');

    const [attendance] = await load(prisma, [departmentId]);
    expect(attendance!.days.map((day) => day.date)).toEqual([from, addDays(from, 1), addDays(from, 2), addDays(from, 3), to]);

    const last = attendance!.days[4]!;
    expect(last.status).toBe('worked');
    expect(last.flags.noExit).toBe(false);
    expect(last.workedMinutes).toBe(12 * 60 + 20);

    // Первый день: утренний выход ушёл к смене накануне — у первого дня проходов нет, прогул.
    const first = attendance!.days[0]!;
    expect(first.status).toBe('absent');
    expect(first.flags.noEntry).toBe(false);
    expect(attendance!.summary.workedDays).toBe(1);
  });
});
