import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SQL } from 'bun';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createE2eDatabase, createIsolatedPrisma, type E2eDatabase, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { ISAPI_EVENT_KINDS, isapiEventKind } from '../devices/driver/isapi-event-kinds';

/**
 * Вид события в журнале (шаг 250, ADR-0049, п. 5, 10): колонка `kind` у
 * `events` и `events_archive`, CHECK `events_kind` и перевод старых строк
 * миграцией `event_kind`.
 */

const MIGRATION = fileURLToPath(
  new URL('../../../prisma/migrations/20261112120000_event_kind/migration.sql', import.meta.url),
);
const migrationSql = readFileSync(MIGRATION, 'utf8').replaceAll('\r\n', '\n');

/** Таблица перевода, как она записана в миграции: `(major, minor, 'kind')`. */
function migrationTranslation(): Map<string, string> {
  const block = migrationSql.split('INSERT INTO "event_kind_translation"')[1]!.split(';')[0]!;
  const rows = [...block.matchAll(/\((\d+), (\d+), '([^']+)'\)/g)];
  return new Map(rows.map(([, major, minor, kind]) => [`${major}/${minor}`, kind!]));
}

function driverTranslation(): Map<string, string> {
  const result = new Map<string, string>();
  for (const [major, minors] of Object.entries(ISAPI_EVENT_KINDS)) {
    for (const [minor, kind] of Object.entries(minors)) result.set(`${Number(major)}/${Number(minor)}`, kind);
  }
  return result;
}

describe('вид события в журнале: CHECK events_kind', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('event-kind');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  const terminalRow = (serialNo: bigint, kind: string | null) => ({
    deviceId: crypto.randomUUID(),
    serialNo,
    occurredAt: new Date(),
    deviceNameSnapshot: 'Проходная',
    major: 5,
    minor: 0x4b,
    kind,
    receivedAt: new Date(),
  });

  it('событие терминала без вида база не принимает', async () => {
    await expectRejects(() => prisma.event.create({ data: terminalRow(1n, null) }));
    await expectRejects(() => prisma.eventArchive.create({ data: { ...terminalRow(1n, null), id: 1n } }));
    // С видом та же строка проходит: отказ дал именно вид.
    await prisma.event.create({ data: terminalRow(2n, 'passage.face') });
  });

  it('у записи аудита вида нет', async () => {
    const audit = { type: 'device.connectionLost', summary: 'Потеряна связь с устройством Проходная' };
    await expectRejects(() => prisma.event.create({ data: { ...audit, kind: 'passage.face' } }));
    await expectRejects(() => prisma.eventArchive.create({ data: { ...audit, id: 2n, kind: 'passage.face' } }));
    await prisma.event.create({ data: audit });
  });
});

describe('миграция event_kind', () => {
  it('перевод в миграции совпадает с таблицей драйвера', () => {
    const migration = migrationTranslation();
    const driver = driverTranslation();
    // Ни лишних, ни пропущенных кодов, у каждого — тот же вид.
    expect(Object.fromEntries(migration)).toEqual(Object.fromEntries(driver));
    expect(migration.size).toBeGreaterThan(100);
  });

  describe('перевод старых строк', () => {
    let database: E2eDatabase;
    let sql: SQL;

    beforeAll(async () => {
      database = await createE2eDatabase('event-kind-migration');
      const url = new URL(database.databaseUrl);
      url.search = '';
      sql = new SQL({ url: url.toString(), max: 1 });
    });

    afterAll(async () => {
      await sql?.close();
      await database?.drop();
    });

    /**
     * База — в состоянии до миграции: колонки `kind` нет, CHECK — прежний (тело
     * миграции без строк о виде). Архивный месяц прошёл через DETACH/ATTACH, как
     * при переносе (шаг 235): у его партиции CHECK унаследован при ATTACH.
     */
    async function revertToBeforeMigration(): Promise<void> {
      const check = /ALTER TABLE "events" ADD CONSTRAINT "events_kind" CHECK \(\n([\s\S]*?)\n\);/.exec(migrationSql)![1]!;
      const oldCheck = check
        .split('\n')
        .filter((line) => !line.includes('"kind"'))
        .join('\n');
      for (const table of ['events', 'events_archive']) {
        await sql.unsafe(`ALTER TABLE "${table}" DROP CONSTRAINT "events_kind"`);
        await sql.unsafe(`ALTER TABLE "${table}" DROP COLUMN "kind"`);
        await sql.unsafe(`ALTER TABLE "${table}" ADD CONSTRAINT "events_kind" CHECK (\n${oldCheck}\n)`);
      }
      await sql.unsafe(`CREATE TABLE "events_2025_01" PARTITION OF "events" FOR VALUES FROM ('2025-01-01') TO ('2025-02-01')`);
      await sql.unsafe(`CREATE TABLE "events_2025_02" PARTITION OF "events" FOR VALUES FROM ('2025-02-01') TO ('2025-03-01')`);
      await sql.unsafe(`ALTER TABLE "events" DETACH PARTITION "events_2025_01"`);
      await sql.unsafe(`ALTER TABLE "events_archive" ATTACH PARTITION "events_2025_01" FOR VALUES FROM ('2025-01-01') TO ('2025-02-01')`);
    }

    /** Коды строк: известные, одинаковый minor у разных major, неизвестные обоих классов. */
    const CODES: ReadonlyArray<readonly [number, number]> = [
      [0x5, 0x4b],
      [0x5, 0x09],
      [0x5, 0x1b],
      [0x2, 0x400],
      [0x3, 0x400],
      [0x5, 0x999],
      [0x1, 0x999],
    ];

    async function insertOldRows(table: 'events' | 'events_archive', occurredAt: string): Promise<void> {
      for (const [i, [major, minor]] of CODES.entries()) {
        await sql.unsafe(
          `INSERT INTO "${table}" (id, occurred_at, device_id, device_name_snapshot, serial_no, major, minor, received_at)
           VALUES (nextval(pg_get_serial_sequence(current_schema() || '.events', 'id')), '${occurredAt}',
                   '00000000-0000-4000-8000-000000000001', 'Проходная', ${i + 1}, ${major}, ${minor}, now())`,
        );
      }
      await sql.unsafe(
        `INSERT INTO "${table}" (id, occurred_at, type, summary)
         VALUES (nextval(pg_get_serial_sequence(current_schema() || '.events', 'id')), '${occurredAt}', 'system.started', 'Сервер запущен')`,
      );
    }

    it('миграция переводит старые строки обеих таблиц', async () => {
      await revertToBeforeMigration();
      await insertOldRows('events', '2025-02-10T09:00:00Z');
      await insertOldRows('events_archive', '2025-01-10T09:00:00Z');

      // Файл миграции целиком, как его выполнит prisma migrate deploy: с BEGIN/COMMIT.
      await sql.unsafe(migrationSql).simple();

      for (const table of ['events', 'events_archive'] as const) {
        const rows: Array<{ major: number | null; minor: number | null; kind: string | null; type: string | null }> =
          await sql.unsafe(`SELECT major, minor, kind, type FROM "${table}" ORDER BY id`);
        const terminal = rows.filter((row) => row.type === null);
        expect(terminal.map((row) => [row.major, row.minor, row.kind]), table).toEqual(
          CODES.map(([major, minor]) => [major, minor, isapiEventKind(major, minor)]),
        );
        expect(rows.filter((row) => row.type !== null).map((row) => row.kind), table).toEqual([null]);
      }

      // Неизвестные — по классу кода: тревога остаётся тревогой.
      expect(isapiEventKind(0x5, 0x999)).toBe('device.unknown');
      expect(isapiEventKind(0x1, 0x999)).toBe('alarm.unknown');

      // После миграции CHECK снова требует вид — и у перенесённой партиции архива.
      await expectRejects(() =>
        sql.unsafe(
          `INSERT INTO "events_archive" (id, occurred_at, device_id, device_name_snapshot, serial_no, major, minor, received_at)
           VALUES (999999, '2025-01-11T09:00:00Z', '00000000-0000-4000-8000-000000000001', 'Проходная', 100, 5, 75, now())`,
        ),
      );
    });
  });
});

