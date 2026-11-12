import { randomUUID } from 'node:crypto';
import { FIXED_RU_HOLIDAYS, PASSAGE_CODES, addDays, fixedHolidayDate, zonedDateString } from '@reflex/shared';
import type { PrismaClient } from '../../generated/prisma/client';
import { isapiEventKind } from '../modules/devices/driver/isapi-event-kinds';
import { EventsPartitionService } from '../modules/events/events-partition.service';
import { EventsArchiveState } from '../modules/events/events-archive-state';

/** Объём реального объекта (шаг 157): сотрудники, подразделения, зоны, двери, строки журнала. */
export const REPORT_LOAD_PERSONAS = 2000;
export const REPORT_LOAD_DEPARTMENTS = 30;
export const REPORT_LOAD_ZONES = 6;
export const REPORT_LOAD_DOORS = 40;
export const REPORT_LOAD_EVENTS = 3_000_000;
/** Сегодня и 91 день до него — три месяца. */
export const REPORT_LOAD_DAYS = 92;

/** Листья дерева: по 100 сотрудников; 16 — пятидневка (80 %), 3 — 2/2 (15 %), 1 — без графика (5 %). */
const LEAVES = 20;
const PERSONAS_PER_LEAF = REPORT_LOAD_PERSONAS / LEAVES;
const WEEKLY_LEAVES = 16;
const CYCLE_LEAVES = 3;

/** Доли строк журнала от общего числа (шаг 157, «Данные»). */
const DENIED_SHARE = 0.02;
const ALARM_SHARE = 0.005;
const AUDIT_SHARE = 0.05;
/** Доли от рабочих дней и проходов. */
const TRANSITION_SHARE = 0.1;
const ABANDONED_SHARE = 0.03;
/** Невыход без отсутствия — прогул. */
const SKIP_SHARE = 0.03;

/** Все коды журнала здесь — события доступа, major 0x5. */
const ACCESS_MAJOR = 0x5;
const FACE_PASSAGE_MINOR = 0x4b;
/** «Нет прав доступа» — сотруднику; «карта не зарегистрирована» — неизвестной карте. */
const DENIED_PERSONA_MINOR = 0x06;
const DENIED_UNKNOWN_CARD_MINOR = 0x09;
/** Взлом двери и «не закрыта вовремя». */
const DOOR_ALARM_MINORS = [0x1b, 0x1c];
/** «Дверь открыта» / «Дверь закрыта» — хранятся (категория `door`), но в отчёты проходов не входят. */
const DOOR_OPENED_CLOSED_MINORS = [0x19, 0x1a];

export interface ReportLoadFixture {
  readonly today: string;
  /** Корень с половиной сотрудников (1000) — область табеля и PDF. */
  readonly halfRootId: string;
  readonly rows: {
    readonly events: number;
    readonly passages: number;
    readonly denied: number;
    readonly alarms: number;
    readonly audit: number;
    readonly doorNoise: number;
    readonly abandoned: number;
  };
}

/**
 * Данные нагрузочного прогона отчётов (шаг 157) в схеме теста: 2000 сотрудников
 * в 30 подразделениях (дерево глубиной 3), 40 дверей в 6 зонах (у 4 выход только
 * кнопкой), графики (80 % пятидневка, 15 % 2/2, 5 % без графика), праздники
 * года, отпуска у 5 % и 3 млн строк `events` за три месяца по сегодня.
 *
 * Журнал — SQL (`generate_series`, `random()` после `setseed`) в одной
 * транзакции: одно соединение, поэтому `setseed` действует на все вставки.
 * Проходы — вход и выход в рабочий день (у пятидневки — с обедом), 10 % дней —
 * переход между зонами и обратно; до 3 млн добивают отказы (2 %), тревоги
 * дверей (0,5 %), записи аудита (5 %) и «дверь открыта/закрыта» — то, что
 * терминал пишет на каждое открытие. 3 % проходов — `abandoned`.
 *
 * Сегодня все, кто пришёл, ещё внутри (вход за 5–240 минут до `now`, выхода
 * нет): табло и эвакуация считаются на полном объекте в любое время прогона.
 */
export async function seedReportLoad(prisma: PrismaClient, now: Date, timeZone: string): Promise<ReportLoadFixture> {
  const today = zonedDateString(now, timeZone);
  const firstDay = addDays(today, -(REPORT_LOAD_DAYS - 1));
  const groupId = (await prisma.accessGroup.findFirstOrThrow({ select: { id: true } })).id;

  // Дерево: 2 корня → по 4 отдела → 2 или 3 листа (2 + 8 + 20 = 30).
  const departments: Array<{ id: string; name: string; parentId: string | null; path: string; depth: number; sortOrder: number }> = [];
  const leaves: string[] = [];
  const roots: string[] = [];
  for (let r = 0; r < 2; r += 1) {
    const root = { id: randomUUID(), name: `Нагрузка ${r + 1}`, parentId: null, path: '', depth: 0, sortOrder: 100 + r };
    departments.push(root);
    roots.push(root.id);
    for (let c = 0; c < 4; c += 1) {
      const child = { id: randomUUID(), name: `Отдел ${r + 1}.${c + 1}`, parentId: root.id, path: root.id, depth: 1, sortOrder: c };
      departments.push(child);
      for (let l = 0; l < (c < 2 ? 3 : 2); l += 1) {
        const leaf = {
          id: randomUUID(),
          name: `Группа ${r + 1}.${c + 1}.${l + 1}`,
          parentId: child.id,
          path: `${root.id}/${child.id}`,
          depth: 2,
          sortOrder: l,
        };
        departments.push(leaf);
        leaves.push(leaf.id);
      }
    }
  }
  if (departments.length !== REPORT_LOAD_DEPARTMENTS || leaves.length !== LEAVES) {
    throw new Error('Report load fixture: department tree shape mismatch');
  }
  for (const department of departments) await prisma.department.create({ data: department });

  // Зоны и двери: в каждой зоне 2 входа и 2 выхода снаружи (24), между зонами — 16.
  const zones: number[] = [];
  for (let z = 0; z < REPORT_LOAD_ZONES; z += 1) {
    zones.push((await prisma.territory.create({ data: { name: `Корпус ${z + 1}` } })).id);
  }
  const doors: Array<{ id: string; name: string; zone: number; role: 'in' | 'out' | 'inner'; k: number }> = [];
  for (let z = 0; z < REPORT_LOAD_ZONES; z += 1) {
    for (let k = 0; k < 2; k += 1) doors.push({ id: randomUUID(), name: `Вход ${z + 1}.${k + 1}`, zone: zones[z]!, role: 'in', k });
    for (let k = 0; k < 2; k += 1) doors.push({ id: randomUUID(), name: `Выход ${z + 1}.${k + 1}`, zone: zones[z]!, role: 'out', k });
  }
  for (let i = 0; i < REPORT_LOAD_DOORS - REPORT_LOAD_ZONES * 4; i += 1) {
    doors.push({ id: randomUUID(), name: `Переход ${i + 1}`, zone: zones[i % REPORT_LOAD_ZONES]!, role: 'inner', k: Math.floor(i / REPORT_LOAD_ZONES) });
  }
  let buttonOnly = 0;
  for (const door of doors) {
    const inner = door.role === 'inner';
    // Первые 4 входа — выход только кнопкой (ADR-0025): табло об этом пишет.
    const exitByButton = door.role === 'in' && buttonOnly < 4;
    if (exitByButton) buttonOnly += 1;
    await prisma.device.create({
      data: {
        catalogModel: 'iflow.f-kd-3323pmc',
        id: door.id,
        name: door.name,
        territoryId: door.zone,
        outerTerritoryId: inner ? zones[(zones.indexOf(door.zone) + REPORT_LOAD_ZONES - 1) % REPORT_LOAD_ZONES]! : null,
        terminalDirection: door.role === 'out' ? 'out' : 'in',
        buttonDirection: exitByButton ? 'out' : null,
      },
    });
  }

  // Графики: пятидневка 09:00–18:00 с часом обеда; 2/2 — 08:00–20:00, без праздников.
  const weekly = await prisma.workSchedule.create({
    data: {
      name: 'Пятидневка (нагрузка)',
      kind: 'weekly',
      lateToleranceMinutes: 5,
      earlyToleranceMinutes: 5,
      calculation: 'firstLast',
      respectHolidays: true,
      days: {
        create: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) =>
          dayIndex <= 5
            ? { dayIndex, isWorking: true, startMinute: 540, durationMinutes: 540, breakMinutes: 60 }
            : { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 },
        ),
      },
    },
  });
  const cycleAnchor = addDays(firstDay, -10);
  const cycle = await prisma.workSchedule.create({
    data: {
      name: '2/2 (нагрузка)',
      kind: 'cycle',
      cycleLength: 4,
      cycleAnchor: new Date(`${cycleAnchor}T00:00:00Z`),
      lateToleranceMinutes: 5,
      earlyToleranceMinutes: 5,
      calculation: 'firstLast',
      respectHolidays: false,
      days: {
        create: [1, 2, 3, 4].map((dayIndex) =>
          dayIndex <= 2
            ? { dayIndex, isWorking: true, startMinute: 480, durationMinutes: 720, breakMinutes: 60 }
            : { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 },
        ),
      },
    },
  });
  const validFrom = new Date(`${addDays(firstDay, -10)}T00:00:00Z`);
  await prisma.departmentWorkSchedule.createMany({
    data: leaves.slice(0, WEEKLY_LEAVES + CYCLE_LEAVES).map((departmentId, index) => ({
      departmentId,
      validFrom,
      workScheduleId: index < WEEKLY_LEAVES ? weekly.id : cycle.id,
    })),
  });

  // Праздники лет периода — неизменные даты РФ.
  const years = [...new Set([Number(firstDay.slice(0, 4)), Number(today.slice(0, 4))])];
  await prisma.holiday.createMany({
    data: years.flatMap((year) =>
      FIXED_RU_HOLIDAYS.map((monthDay) => ({
        date: new Date(`${fixedHolidayDate(year, monthDay)}T00:00:00Z`),
        kind: 'holiday',
        name: 'Праздник',
      })),
    ),
    skipDuplicates: true,
  });

  const partitions = new EventsPartitionService(prisma as never, 3_600_000, new EventsArchiveState(prisma as never));
  const months = Array.from({ length: REPORT_LOAD_DAYS + 2 }, (_, day) => new Date(`${addDays(firstDay, day - 1)}T12:00:00Z`));
  await partitions.ensurePartitionsFor(months);

  const leafValues = leaves
    .map((id, index) => {
      const kind = index < WEEKLY_LEAVES ? 'weekly' : index < WEEKLY_LEAVES + CYCLE_LEAVES ? 'cycle' : 'none';
      return `('${id}'::uuid, ${index}, '${kind}', ${zones[index % REPORT_LOAD_ZONES]})`;
    })
    .join(', ');
  const doorValues = doors.map((door) => `('${door.id}'::uuid, '${door.name}', ${door.zone}, '${door.role}', ${door.k})`).join(', ');
  const tz = timeZone.replaceAll("'", '');
  const nowSql = `'${now.toISOString()}'::timestamptz AT TIME ZONE 'UTC'`;
  /** Локальная дата + минуты → момент UTC, как хранит `events.occurred_at`. */
  const at = (day: string, minutes: string) =>
    `((${day})::timestamp + (${minutes}) * interval '1 minute') AT TIME ZONE '${tz}' AT TIME ZONE 'UTC'`;
  const passageCodes = PASSAGE_CODES.map(({ major, minor }) => `(${major}, ${minor})`).join(', ');

  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRawUnsafe('SELECT setseed(0.157)::text');
      // Строки, что уже есть в схеме (аудит активации), — в счёт трёх миллионов.
      const [before] = await tx.$queryRawUnsafe<Array<{ count: bigint }>>('SELECT count(*) AS count FROM events');
      const existing = Number(before!.count);
      // Временная последовательность живёт до конца сеанса — удаляется в конце транзакции.
      await tx.$executeRawUnsafe('CREATE TEMP SEQUENCE load_serial');
      await tx.$executeRawUnsafe(`CREATE TEMP TABLE load_leaf (department_id uuid, leaf int, kind text, zone int) ON COMMIT DROP`);
      await tx.$executeRawUnsafe(`INSERT INTO load_leaf VALUES ${leafValues}`);
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE load_door (device_id uuid, name text, zone int, role text, k int) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(`INSERT INTO load_door VALUES ${doorValues}`);

      // Сотрудники: по 100 на лист.
      await tx.$executeRawUnsafe(`
        INSERT INTO personas (id, last_name, first_name, middle_name, search_name, department_id, access_group_id, updated_at)
        SELECT gen_random_uuid(), 'Сотрудник' || g, 'Нагрузочный', 'Тестович',
               lower('Сотрудник' || g || ' нагрузочный тестович'), l.department_id, '${groupId}'::uuid, now()
        FROM generate_series(0, ${REPORT_LOAD_PERSONAS - 1}) AS g
        JOIN load_leaf l ON l.leaf = g / ${PERSONAS_PER_LEAF}`);
      await tx.$executeRawUnsafe(`
        CREATE TEMP TABLE load_person ON COMMIT DROP AS
        SELECT p.id, p.department_id, p.terminal_no, l.kind, l.zone,
               row_number() OVER (ORDER BY p.terminal_no) AS n
        FROM personas p JOIN load_leaf l ON l.department_id = p.department_id`);

      // Отпуск у 5 %: две недели, начиная за 40–20 дней до сегодня.
      await tx.$executeRawUnsafe(`
        INSERT INTO absences (id, persona_id, kind, date_from, date_to, updated_at)
        SELECT gen_random_uuid(), id, 'vacation', d, d + 13, now()
        FROM load_person, LATERAL (SELECT '${today}'::date - 40 + (n % 20)::int AS d) s
        WHERE n % 20 = 0`);

      // Рабочие дни: по графику, без праздников (у пятидневки и «без графика»), без отпуска, 3 % — прогул.
      await tx.$executeRawUnsafe(`
        CREATE TEMP TABLE load_workday ON COMMIT DROP AS
        SELECT p.id AS persona_id, p.department_id, p.terminal_no, p.kind, p.zone, d::date AS day
        FROM load_person p
        CROSS JOIN generate_series('${firstDay}'::date, '${today}'::date, interval '1 day') AS d
        WHERE CASE p.kind
                WHEN 'cycle' THEN (d::date - '${cycleAnchor}'::date) % 4 IN (0, 1)
                ELSE extract(isodow FROM d) < 6 AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.date = d::date)
              END
          AND NOT EXISTS (
            SELECT 1 FROM absences a WHERE a.persona_id = p.id AND d::date BETWEEN a.date_from AND a.date_to)
          AND random() >= ${SKIP_SHARE}`);

      // Проходы: вход, обед (у пятидневки и «без графика»), выход; сегодня — только вход, недавно.
      /** Вид по коду ISAPI — как его пишет приём (ADR-0049): CASE по выражению minor той же строки. */
      const kindOf = (minors: readonly number[], minorSql: string) =>
        `CASE ${minorSql} ${minors.map((minor) => `WHEN ${minor} THEN '${isapiEventKind(ACCESS_MAJOR, minor)}'`).join(' ')} END`;
      const faceKind = `'${isapiEventKind(ACCESS_MAJOR, FACE_PASSAGE_MINOR)}'`;
      const terminal = `(occurred_at, device_id, device_name_snapshot, serial_no, major, minor, kind, received_at,
          persona_id, department_id, employee_no, from_territory_id, to_territory_id)`;
      const passages = await tx.$executeRawUnsafe(`
        INSERT INTO events ${terminal}
        SELECT m.ts, dr.device_id, dr.name, nextval('load_serial'), ${ACCESS_MAJOR}, ${FACE_PASSAGE_MINOR}, ${faceKind}, m.ts,
               w.persona_id, w.department_id, w.terminal_no::text,
               CASE WHEN m.dir = 'in' THEN NULL ELSE w.zone END,
               CASE WHEN m.dir = 'in' THEN w.zone ELSE NULL END
        FROM load_workday w
        CROSS JOIN LATERAL (VALUES
          (1, 'in', CASE WHEN w.day = '${today}'::date
                      THEN ${nowSql} - (5 + random() * 235) * interval '1 minute'
                      ELSE ${at('w.day', `CASE w.kind WHEN 'cycle' THEN 480 ELSE 540 END - 25 + random() * 35`)} END),
          (2, 'out', ${at('w.day', '750 + random() * 30')}),
          (3, 'in', ${at('w.day', '800 + random() * 30')}),
          (4, 'out', ${at('w.day', `CASE w.kind WHEN 'cycle' THEN 1200 ELSE 1080 END - 10 + random() * 40`)})
        ) AS m(seq, dir, ts)
        JOIN load_door dr ON dr.zone = w.zone AND dr.role = m.dir AND dr.k = (w.terminal_no + extract(doy FROM w.day)::int) % 2
        WHERE (w.kind <> 'cycle' OR m.seq IN (1, 4))
          AND (w.day < '${today}'::date OR m.seq = 1)
          AND m.ts < ${nowSql}`);

      // 10 % рабочих дней (кроме сегодня) — в соседнюю зону и обратно через межзонную дверь.
      const transitions = await tx.$executeRawUnsafe(`
        INSERT INTO events ${terminal}
        SELECT m.ts, dr.device_id, dr.name, nextval('load_serial'), ${ACCESS_MAJOR}, ${FACE_PASSAGE_MINOR}, ${faceKind}, m.ts,
               t.persona_id, t.department_id, t.terminal_no::text, m.from_zone, m.to_zone
        FROM (
          SELECT w.*, lz.zone AS next_zone, ${at('w.day', '600 + random() * 60')} AS out_at
          FROM load_workday w
          JOIN LATERAL (SELECT zone FROM load_leaf ORDER BY zone > w.zone DESC, zone LIMIT 1) lz ON TRUE
          WHERE w.day < '${today}'::date AND random() < ${TRANSITION_SHARE}
        ) t
        CROSS JOIN LATERAL (VALUES
          (t.out_at, t.zone, t.next_zone),
          (t.out_at + (30 + random() * 60) * interval '1 minute', t.next_zone, t.zone)
        ) AS m(ts, from_zone, to_zone)
        JOIN load_door dr ON dr.role = 'inner' AND dr.k = 0 AND dr.zone = m.to_zone
        WHERE m.from_zone <> m.to_zone`);

      const passageRows = passages + transitions;
      const denied = Math.round(REPORT_LOAD_EVENTS * DENIED_SHARE);
      const alarms = Math.round(REPORT_LOAD_EVENTS * ALARM_SHARE);
      const audit = Math.round(REPORT_LOAD_EVENTS * AUDIT_SHARE);
      const doorNoise = REPORT_LOAD_EVENTS - passageRows - denied - alarms - audit - existing;
      if (doorNoise < 0) throw new Error(`Report load fixture: ${passageRows} passages exceed the events budget`);

      /** Случайный момент периода в 07:00–21:00 по местному времени, не позже `now`. */
      const randomMoment = `LEAST(${at(`'${firstDay}'::date + (random() * ${REPORT_LOAD_DAYS - 1})::int`, '420 + random() * 840')}, ${nowSql} - interval '1 second')`;
      /** Код по номеру строки `g` — по кругу. */
      const pick = (minors: readonly number[]) => `(ARRAY[${minors.join(', ')}])[g % ${minors.length} + 1]`;
      /** Дверь по номеру строки — по кругу. */
      const doorOf = `JOIN (SELECT device_id, name, row_number() OVER (ORDER BY name) - 1 AS i FROM load_door) dr
            ON dr.i = g % ${REPORT_LOAD_DOORS}`;

      // Отказы: чётные — сотруднику («нет прав»), нечётные — неизвестной карте.
      await tx.$executeRawUnsafe(`
        INSERT INTO events ${terminal.replace('employee_no,', 'employee_no, card_no,')}
        SELECT s.ts, dr.device_id, dr.name, nextval('load_serial'), ${ACCESS_MAJOR},
               ${pick([DENIED_PERSONA_MINOR, DENIED_UNKNOWN_CARD_MINOR])},
               ${kindOf([DENIED_PERSONA_MINOR, DENIED_UNKNOWN_CARD_MINOR], pick([DENIED_PERSONA_MINOR, DENIED_UNKNOWN_CARD_MINOR]))}, s.ts,
               p.id, p.department_id, p.terminal_no::text, CASE WHEN p.id IS NULL THEN '9' || g END, NULL, NULL
        FROM generate_series(1, ${denied}) AS g
        CROSS JOIN LATERAL (SELECT ${randomMoment} AS ts) s
        ${doorOf}
        LEFT JOIN load_person p ON g % 2 = 0 AND p.n = 1 + g % ${REPORT_LOAD_PERSONAS}`);

      // Тревоги дверей и «дверь открыта/закрыта» — без сотрудника.
      for (const [count, minors] of [
        [alarms, DOOR_ALARM_MINORS],
        [doorNoise, DOOR_OPENED_CLOSED_MINORS],
      ] as const) {
        await tx.$executeRawUnsafe(`
          INSERT INTO events (occurred_at, device_id, device_name_snapshot, serial_no, major, minor, kind, received_at)
          SELECT s.ts, dr.device_id, dr.name, nextval('load_serial'), ${ACCESS_MAJOR}, ${pick(minors)}, ${kindOf(minors, pick(minors))}, s.ts
          FROM generate_series(1, ${count}) AS g
          CROSS JOIN LATERAL (SELECT ${randomMoment} AS ts) s
          ${doorOf}`);
      }

      // Записи аудита: правки сотрудников оператором.
      await tx.$executeRawUnsafe(`
        INSERT INTO events (occurred_at, type, persona_id, department_id, summary, actor_name_snapshot)
        SELECT ${randomMoment}, 'persona.updated', p.id, p.department_id, 'Изменён сотрудник', 'Оператор'
        FROM generate_series(1, ${audit}) AS g
        JOIN load_person p ON p.n = 1 + g % ${REPORT_LOAD_PERSONAS}`);

      // 3 % проходов — отказ от прохода по датчику двери.
      const abandoned = await tx.$executeRawUnsafe(`
        INSERT INTO passage_outcomes (occurred_at, device_id, serial_no, outcome)
        SELECT occurred_at, device_id, serial_no, 'abandoned'
        FROM events
        WHERE type IS NULL AND persona_id IS NOT NULL AND (major, minor) IN (${passageCodes})
          AND random() < ${ABANDONED_SHARE}`);

      await tx.$executeRawUnsafe('DROP SEQUENCE load_serial');
      return { passages: passageRows, denied, alarms, audit, doorNoise, abandoned };
    },
    { timeout: 30 * 60_000, maxWait: 60_000 },
  );

  for (const table of ['events', 'passage_outcomes', 'personas', 'absences', 'devices', 'departments']) {
    await prisma.$executeRawUnsafe(`ANALYZE "${table}"`);
  }
  const [total] = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>('SELECT count(*) AS count FROM events');

  return {
    today,
    halfRootId: roots[0]!,
    rows: { events: Number(total!.count), ...rows },
  };
}
