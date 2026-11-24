import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES, zonedInstant, type ReportResult, type ReportTableSection } from '@reflex/shared';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_CLOCK, REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const TEXT = REPORT_MESSAGES.notArrived;

/** Понедельник, 09:20 по Москве — «сейчас» отчёта. */
const TODAY = '2025-09-01';
const NOW = zonedInstant(TODAY, 9 * 60 + 20, TZ);

/** ФИО сотрудника сценария: фамилия — его роль. */
const fio = (lastName: string): string => `${lastName} Тест`;

/**
 * «Не пришли сегодня» — `GET /reports/notArrived` (шаг 155): смена началась,
 * допуск прошёл, прохода нет. «Сейчас» — через `REPORT_CLOCK`.
 */
describe('Отчёт «Не пришли сегодня» — GET /reports/notArrived (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  let serial = 0;
  let result: ReportResult;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-not-arrived', {
      override: (builder) =>
        builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ).overrideProvider(REPORT_CLOCK).useValue(() => NOW),
    });
    viewer = await e2e.operator(['reports.view']);
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Не пришли', slot: 46 } })).id;

    /** Подразделение со своей пятидневкой: начало и допуск опоздания. */
    async function department(name: string, startMinute: number, lateToleranceMinutes: number): Promise<string> {
      const schedule = await e2e.prisma.workSchedule.create({
        data: {
          name,
          kind: 'weekly',
          lateToleranceMinutes,
          earlyToleranceMinutes: 0,
          calculation: 'firstLast',
          respectHolidays: true,
          days: {
            create: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) =>
              dayIndex <= 5
                ? { dayIndex, isWorking: true, startMinute, durationMinutes: 480, breakMinutes: 0 }
                : { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 },
            ),
          },
        },
      });
      const id = (await e2e.prisma.department.create({ data: { name, parentId: null, depth: 0 } })).id;
      await e2e.prisma.departmentWorkSchedule.create({
        data: { departmentId: id, validFrom: toDbDate('2025-01-01'), workScheduleId: schedule.id },
      });
      return id;
    }

    async function persona(key: string, departmentId: string): Promise<string> {
      const id = (
        await e2e.prisma.persona.create({
          data: { lastName: key, firstName: 'Тест', middleName: null, searchName: key.toLowerCase(), departmentId, accessGroupId: groupId },
        })
      ).id;
      return id;
    }

    const warehouse = await department('Склад', 9 * 60, 5);
    const office = await department('Офис', 9 * 60, 30);
    const workshop = await department('Цех', 10 * 60, 5);

    await persona('Опоздавший', warehouse);
    await persona('Вдопуске', office);
    const onVacation = await persona('Вотпуске', warehouse);
    await e2e.prisma.absence.create({
      data: { personaId: onVacation, kind: 'vacation', dateFrom: toDbDate(TODAY), dateTo: toDbDate(TODAY) },
    });
    const arrived = await persona('Пришедший', warehouse);
    await entry(arrived, warehouse, zonedInstant(TODAY, 9 * 60 + 10, TZ));
    await persona('Позднийстарт', workshop);

    const res = await viewer.get<ReportResult>('/reports/notArrived');
    expect(res.status).toBe(200);
    result = res.body;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function entry(personaId: string, departmentId: string, occurredAt: Date): Promise<void> {
    await e2e.get(EventsPartitionService).ensurePartitionsFor([occurredAt]);
    await e2e.prisma.event.create({
      data: {
        occurredAt,
        deviceId: crypto.randomUUID(),
        deviceNameSnapshot: 'Проходная',
        serialNo: BigInt(++serial),
        major: FACE_ACCESS.major,
        minor: FACE_ACCESS.minor,
        kind: isapiEventKind(FACE_ACCESS.major, FACE_ACCESS.minor),
        receivedAt: occurredAt,
        personaId,
        departmentId,
        fromTerritoryId: null,
        toTerritoryId: 1,
      },
    });
  }

  const listed = () => (result.sections[0] as ReportTableSection).rows.map((row) => row.cells.persona!.text);

  it('смена началась, допуск прошёл, прохода нет — в списке', () => {
    expect(result.title).toBe(REPORT_MESSAGES.types.notArrived.title);
    expect(result.period).toBeNull();
    expect(result.subtitle[0]).toBe(TEXT.asOfLine('09:20'));
    expect(listed()).toEqual([fio('Опоздавший')]);

    const cells = (result.sections[0] as ReportTableSection).rows[0]!.cells;
    expect(cells.department!.text).toBe('Склад');
    expect(cells.shiftStart!.text).toBe('09:00');
    expect(cells.lateBy!.text).toBe('20 мин');

    // Не пришли 1 из 4 запланированных (отпуск — не запланирован).
    expect(result.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      [TEXT.kpis.notArrived, '1'],
      [TEXT.kpis.planned, '4'],
    ]);
  });

  it('в допуске — нет', () => {
    expect(listed()).not.toContain(fio('Вдопуске'));
  });

  it('в отпуске — нет', () => {
    expect(listed()).not.toContain(fio('Вотпуске'));
  });

  it('пришёл — нет', () => {
    expect(listed()).not.toContain(fio('Пришедший'));
  });

  it('смена ещё не началась — нет', () => {
    expect(listed()).not.toContain(fio('Позднийстарт'));
  });
});
