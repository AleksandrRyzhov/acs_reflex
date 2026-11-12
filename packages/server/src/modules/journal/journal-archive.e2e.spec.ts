import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeJournalCursor, type AccessJournalEntry, type JournalEntry, type JournalPage } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { withEventKind } from '../../testing/terminal-events';
import { moveMonthToArchiveForTest } from '../../testing/events-archive';
import { PassagePhotoStorage, passagePhotoKeyOfRow } from '../devices/events/passage-photo-storage';
import { EventsArchiveState } from '../events/events-archive-state';
import { EventsPartitionService } from '../events/events-partition.service';
import { JournalRepository } from './journal.repository';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Строк терминала в каждом месяце. */
const PER_MONTH = 40;

/** Начало месяца по UTC, `offset` месяцев назад от текущего. */
function monthStart(offset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
}

/**
 * Лента журнала с архивом (шаг 237, ADR-0047, п. 18): `archive=1` продолжает
 * страницы в `events_archive`, когда оперативные строки периода кончились;
 * без галочки ответ говорит, что период доходит до архива.
 *
 * Пять месяцев по 40 проходов: три оперативных (−3…−1) и два архивных (−5, −4).
 * Текущий месяц пуст — строки не зависят от сегодняшнего числа.
 */
describe('Журнал с архивом — GET /events?archive= (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  let photosDir: string;
  let deviceId: string;
  let personaId: string;

  const boundary = monthStart(3);
  const period = { from: monthStart(5).toISOString(), to: monthStart(0).toISOString() };
  /** Ключи всех проходов периода, новые сверху — эталон обхода. */
  let expectedKeys: string[] = [];
  /** Архивный проход с кадром и итогом по датчику. */
  let archivedWithPhoto: Prisma.EventCreateManyInput;

  let serial = 0;
  function row(at: Date, data: Partial<Prisma.EventCreateManyInput> = {}): Prisma.EventCreateManyInput {
    serial += 1;
    return withEventKind({
      deviceId,
      serialNo: BigInt(serial),
      occurredAt: at,
      deviceNameSnapshot: 'Проходная',
      major: 5,
      minor: 0x4b,
      receivedAt: at,
      ...data,
    });
  }

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-journal-archive-'));
    e2e = await createE2eApp('journal-archive', { config: { passagePhotosDir: photosDir } });
    viewer = await e2e.operator(['journal.view', 'personas.view', 'devices.view', 'users.view']);
    const prisma = e2e.prisma;

    deviceId = (await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Главный вход' } })).id;
    const department = await prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } });
    const group = await prisma.accessGroup.create({ data: { name: 'Группа архива', slot: 104 } });
    personaId = (
      await prisma.persona.create({
        data: {
          lastName: 'Архипов',
          firstName: 'Иван',
          middleName: 'Петрович',
          searchName: 'архипов иван петрович',
          departmentId: department.id,
          accessGroupId: group.id,
        },
      })
    ).id;

    const rows: Prisma.EventCreateManyInput[] = [];
    for (const offset of [5, 4, 3, 2, 1]) {
      for (let i = 0; i < PER_MONTH; i++) {
        // Пары строк в одну миллисекунду: порядок внутри пары решает id.
        const at = new Date(monthStart(offset).getTime() + 10 * DAY + Math.floor(i / 2) * HOUR);
        rows.push(row(at));
      }
    }
    // Сотрудник и номер карты — по строке в архивном и в оперативном месяце.
    Object.assign(rows[3]!, { personaId, minor: 0x1, kind: 'passage.card', cardNo: '777000123' });
    Object.assign(rows[3 * PER_MONTH + 5]!, { personaId, minor: 0x1, kind: 'passage.card', cardNo: '777000123' });
    archivedWithPhoto = rows[PER_MONTH + 7]!;

    // Попытки входа (видны только с users.view) — в архивном и оперативном месяце.
    const loginFailed = (at: Date): Prisma.EventCreateManyInput => ({
      occurredAt: at,
      type: 'auth.loginFailed',
      summary: 'Неудачная попытка входа: guest',
    });
    const audits = [loginFailed(new Date(monthStart(5).getTime() + 20 * DAY)), loginFailed(new Date(monthStart(1).getTime() + 20 * DAY))];

    const all = [...rows, ...audits];
    await e2e.get(EventsPartitionService).ensurePartitionsFor(all.map((r) => r.occurredAt as Date));
    await prisma.event.createMany({ data: all });

    const state = e2e.get(EventsArchiveState);
    await moveMonthToArchiveForTest(prisma, monthStart(5), state);
    await moveMonthToArchiveForTest(prisma, monthStart(4), state);
    expect(state.boundary()).toEqual(boundary);

    const stored = [
      ...(await prisma.event.findMany({ where: { type: null, deviceId } })),
      ...(await prisma.eventArchive.findMany({ where: { type: null, deviceId } })),
    ];
    expect(stored).toHaveLength(5 * PER_MONTH);
    expectedKeys = stored
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0))
      .map((r) => encodeJournalCursor({ occurredAt: r.occurredAt.toISOString(), id: r.id.toString() }));

    const photoKey = passagePhotoKeyOfRow({
      deviceId,
      serialNo: archivedWithPhoto.serialNo as bigint,
      occurredAt: archivedWithPhoto.occurredAt as Date,
      deviceReportedAt: null,
    });
    // `now` — время прохода: кадр архивного месяца давно за сроком, иначе хранилище его не примет.
    expect(await e2e.get(PassagePhotoStorage).save(photoKey, JPEG, (archivedWithPhoto.occurredAt as Date).getTime())).toBe('saved');
    await prisma.passageOutcome.create({
      data: {
        deviceId,
        occurredAt: archivedWithPhoto.occurredAt as Date,
        serialNo: archivedWithPhoto.serialNo as bigint,
        outcome: 'abandoned',
      },
    });
  });

  afterAll(async () => {
    await e2e?.close();
    await rm(photosDir, { recursive: true, force: true });
  });

  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 2, 0xff, 0xd9]);
  const list = (query: Record<string, string>, client = viewer) => client.get<JournalPage>('/events', query);
  const keyOf = (item: JournalEntry) => encodeJournalCursor({ occurredAt: item.occurredAt, id: item.id });
  const isArchived = (item: JournalEntry) => new Date(item.occurredAt) < boundary;

  /** Все страницы запроса по `nextCursor`. */
  async function pages(query: Record<string, string>, client = viewer): Promise<JournalPage[]> {
    const result: JournalPage[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await list({ ...query, ...(cursor && { cursor }) }, client);
      expect(res.status).toBe(200);
      result.push(res.body);
      if (!res.body.nextCursor) return result;
      cursor = encodeJournalCursor(res.body.nextCursor);
    }
    throw new Error('too many pages');
  }

  /** Таблицы, которые репозиторий читал за время `run`. */
  async function tablesRead(run: () => Promise<unknown>): Promise<string[]> {
    const spy = spyOn(e2e.get(JournalRepository), 'findPage');
    try {
      await run();
      return spy.mock.calls.map((call) => call[2] ?? 'events');
    } finally {
      spy.mockRestore();
    }
  }

  it('лента с архивом продолжается без пропусков и повторов', async () => {
    const tables: string[] = [];
    const result: JournalPage[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      let body!: JournalPage;
      tables.push(
        ...(await tablesRead(async () => {
          const res = await list({ ...period, sources: 'access', archive: '1', ...(cursor && { cursor }) });
          expect(res.status).toBe(200);
          body = res.body;
        })),
      );
      result.push(body);
      if (!body.nextCursor) break;
      cursor = encodeJournalCursor(body.nextCursor);
    }

    const items = result.flatMap((page) => page.items);
    // Каждая строка периода — ровно один раз, в эталонном порядке (он строго убывает по (occurred_at, id)).
    expect(items.map(keyOf)).toEqual(expectedKeys);
    expect(new Set(items.map(keyOf)).size).toBe(5 * PER_MONTH);
    for (let i = 1; i < items.length; i++) {
      const [prev, next] = [items[i - 1]!, items[i]!];
      const prevAt = new Date(prev.occurredAt).getTime();
      const nextAt = new Date(next.occurredAt).getTime();
      expect(prevAt > nextAt || (prevAt === nextAt && BigInt(prev.id) > BigInt(next.id))).toBe(true);
    }

    // 120 оперативных + 80 архивных = 4 страницы; переход через границу — внутри третьей.
    expect(result.map((page) => page.items.length)).toEqual([50, 50, 50, 50]);
    const crossing = result[2]!.items;
    expect(crossing.filter((item) => !isArchived(item))).toHaveLength(20);
    expect(crossing.filter(isArchived)).toHaveLength(30);
    expect(result.at(-1)!.nextCursor).toBeNull();
    for (const page of result) expect(page.archive).toEqual({ boundary: boundary.toISOString().slice(0, 10), skipped: false });

    // Страницы 1–2 — только events (строк больше страницы), третья — events и добор из архива,
    // четвёртая — курсор раньше границы: только архив.
    expect(tables).toEqual(['events', 'events', 'events', 'events_archive', 'events_archive']);
  });

  it('без archive: последняя страница оперативных, nextCursor = null, archive.skipped = true', async () => {
    const result = await pages({ ...period, sources: 'access' });
    const items = result.flatMap((page) => page.items);
    expect(items).toHaveLength(3 * PER_MONTH);
    expect(items.some(isArchived)).toBe(false);
    expect(result.at(-1)!.nextCursor).toBeNull();
    for (const page of result) expect(page.archive).toEqual({ boundary: boundary.toISOString().slice(0, 10), skipped: true });

    // `archive` — только 1 или 0.
    expect((await list({ ...period, archive: 'yes' })).status).toBe(400);
  });

  it('период целиком свежий: skipped = false, архив не читается', async () => {
    let result: JournalPage[] = [];
    const tables = await tablesRead(async () => {
      result = await pages({ from: boundary.toISOString(), to: period.to, sources: 'access', archive: '1' });
    });
    expect(result.flatMap((page) => page.items)).toHaveLength(3 * PER_MONTH);
    expect(result[0]!.archive.skipped).toBe(false);
    expect(tables).not.toContain('events_archive');

    // Без from — последние сутки: тоже свежий период.
    const day = await list({ archive: '0' });
    expect(day.body.archive).toEqual({ boundary: boundary.toISOString().slice(0, 10), skipped: false });
  });

  it('фильтр сотрудника и поиск работают в архивной части', async () => {
    const byPersona = (await pages({ ...period, personas: personaId, archive: '1' })).flatMap((page) => page.items);
    expect(byPersona.map(isArchived)).toEqual([false, true]);
    expect(byPersona.every((item) => item.personaName === 'Архипов Иван Петрович')).toBe(true);

    const bySearch = (await pages({ ...period, search: '000123', archive: '1' })).flatMap((page) => page.items);
    expect(bySearch.map(isArchived)).toEqual([false, true]);
    expect(bySearch.every((item) => (item as AccessJournalEntry).cardNo === '777000123')).toBe(true);

    // Без галочки — только оперативная.
    const liveOnly = (await pages({ ...period, personas: personaId })).flatMap((page) => page.items);
    expect(liveOnly.map(isArchived)).toEqual([false]);
  });

  it('after + archive=1 — только оперативные', async () => {
    // Ключ самого старого архивного прохода: архив, будь он прочитан, дал бы строки новее него.
    const oldest = expectedKeys.at(-1)!;
    let body!: JournalPage;
    const tables = await tablesRead(async () => {
      const res = await list({ ...period, sources: 'access', archive: '1', after: oldest });
      expect(res.status).toBe(200);
      body = res.body;
    });
    expect(body.items).toHaveLength(50);
    expect(body.items.some(isArchived)).toBe(false);
    expect(body.archive.skipped).toBe(false);
    expect(tables).toEqual(['events']);
  });

  it('права: архивные записи аудита видны по requiredPermission своего типа, как оперативные', async () => {
    const query = { ...period, types: 'auth.loginFailed', archive: '1' };
    const admin = (await pages(query)).flatMap((page) => page.items);
    expect(admin.map((item) => [item.type, isArchived(item)])).toEqual([
      ['auth.loginFailed', false],
      ['auth.loginFailed', true],
    ]);

    const journalOnly = await e2e.operator(['journal.view']);
    expect((await pages(query, journalOnly)).flatMap((page) => page.items)).toEqual([]);
    // Без фильтра типов — тоже: в архивном месяце виден только журнал терминала.
    const month = { from: monthStart(5).toISOString(), to: monthStart(4).toISOString(), archive: '1' };
    const visible = (await pages(month, journalOnly)).flatMap((page) => page.items);
    expect(visible).toHaveLength(PER_MONTH);
    expect(visible.every((item) => item.kind === 'access')).toBe(true);
  });

  it('архивная строка: кадр по той же ссылке, итог прохода, срок кадра', async () => {
    const at = (archivedWithPhoto.occurredAt as Date).toISOString();
    // В ту же миллисекунду — ещё одна строка пары: нужная — по номеру события.
    const items = (await list({ from: at, to: at, devices: deviceId, archive: '1' })).body.items as AccessJournalEntry[];
    expect(items).toHaveLength(2);
    const item = items.find((entry) => entry.serialNo === String(archivedWithPhoto.serialNo))!;
    expect(item).toMatchObject({ serialNo: String(archivedWithPhoto.serialNo), passageOutcome: 'abandoned', photoExpired: false });

    // Ссылка на кадр от таблицы не зависит: тот же маршрут, что у оперативных.
    expect(item.photoUrl).toStartWith('/api/events/');
    const photo = await viewer.raw(item.photoUrl!.replace(/^\/api/, ''));
    expect(photo.status).toBe(200);
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(JPEG);

    // Соседний архивный проход без файла — кадр за сроком, как у старой оперативной строки.
    const month = { from: monthStart(4).toISOString(), to: monthStart(3).toISOString(), archive: '1', sources: 'access' };
    const other = (await pages(month)).flatMap((page) => page.items as AccessJournalEntry[]).find((entry) => entry.photoUrl === null)!;
    expect(other).toMatchObject({ photoExpired: true, passageOutcome: null });
  });
});
