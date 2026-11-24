import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { randomUUID } from 'node:crypto';
import {
  archiveMonthStart,
  type ArchiveJob,
  type ErrorResponse,
  type EventsArchiveStateResponse,
  type StorageOverview,
  type StoragePreview,
} from '@reflex/shared';
import { createE2eApp, type E2eApp } from '../../testing/e2e-app';
import { expectRejects } from '../../testing/expect-rejects';
import { setStorageSettings } from '../../testing/storage-settings';
import { EventsArchiveMover, EVENTS_ARCHIVE_MOVE_OPTIONS, type EventsArchiveMoveOptions } from '../events/events-archive-mover';
import { EventsArchiveState } from '../events/events-archive-state';
import { EventsPartitionService } from '../events/events-partition.service';
import { HealthService } from '../health/health.service';
import { TransientEventsPublisher } from '../sse/transient-events.publisher';
import { EventsArchiveJobs } from './events-archive-jobs';
import { EventsAutoArchive } from './events-auto-archive';
import { STORAGE_CLOCK } from './storage-clock';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

/** Ожидание блокировки и пауза между попытками — короткие: тест о поведении, а не о секундах. */
const MOVE_OPTIONS: EventsArchiveMoveOptions = { lockTimeoutMs: 200, retryDelayMs: 100, attempts: 5 };

/** Месяцы с данными — по UTC, как партиции. */
const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05'] as const;

/**
 * Перенос журнала в архив и возврат, задача, автоархив, API (шаг 235,
 * ADR-0047, п. 8–15, 19). Своя база с данными в пяти месяцах; часы задачи и
 * автоархива подставные — «сейчас» 10 ноября 2026 по часам сервера.
 */
describe('архив журнала: перенос, задача, автоархив (e2e)', () => {
  let e2e: E2eApp;
  let now = new Date(2026, 10, 10, 14, 0);
  let mover: EventsArchiveMover;
  let jobs: EventsArchiveJobs;
  let auto: EventsAutoArchive;
  const deviceId = randomUUID();

  beforeAll(async () => {
    e2e = await createE2eApp('events-archive-jobs', {
      override: (builder) =>
        builder
          .overrideProvider(STORAGE_CLOCK)
          .useValue({ now: () => now })
          .overrideProvider(EVENTS_ARCHIVE_MOVE_OPTIONS)
          .useValue(MOVE_OPTIONS),
    });
    mover = e2e.get(EventsArchiveMover);
    jobs = e2e.get(EventsArchiveJobs);
    auto = e2e.get(EventsAutoArchive);
    // Автоархив выключен, пока тест не включит его сам.
    await setStorageSettings(e2e, { eventsArchiveAfterMonths: null });
    await auto.settled();

    await e2e.get(EventsPartitionService).ensurePartitionsFor(MONTHS.map((month) => archiveMonthStart(month)));
    // Фабрика строк: в каждом месяце — три события терминала и две записи аудита.
    let serialNo = 0;
    for (const month of MONTHS) {
      const start = archiveMonthStart(month).getTime();
      const at = (day: number) => new Date(start + day * 86_400_000);
      await e2e.prisma.event.createMany({
        data: [
          ...[1, 2, 3].map((day) => ({
            occurredAt: at(day),
            deviceId,
            serialNo: ++serialNo,
            major: 5,
            minor: 75,
            kind: isapiEventKind(5, 75),
            receivedAt: at(day),
            deviceNameSnapshot: 'Проходная',
          })),
          ...[4, 5].map((day) => ({ occurredAt: at(day), type: 'system.started' as const, summary: 'Запуск' })),
        ],
      });
    }
    await e2e.prisma.$executeRawUnsafe('ANALYZE events');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  function monthRange(month: string): [Date, Date] {
    const from = archiveMonthStart(month);
    return [from, new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))];
  }

  /** Строки месяца с `xmin`: переписанная строка получила бы новый. */
  async function rowsOf(table: 'events' | 'events_archive', month: string): Promise<Array<{ id: bigint; xmin: string }>> {
    const [from, to] = monthRange(month);
    return e2e.prisma.$queryRawUnsafe(
      `SELECT id, xmin::text AS xmin FROM "${table}" WHERE occurred_at >= $1 AND occurred_at < $2 ORDER BY id`,
      from,
      to,
    );
  }

  async function archivedMonths(): Promise<string[]> {
    const rows = await e2e.prisma.$queryRaw<Array<{ name: string }>>`
      SELECT c.relname AS name
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class p ON p.oid = i.inhparent
      JOIN pg_namespace n ON n.oid = p.relnamespace
      WHERE p.relname = 'events_archive' AND n.nspname = current_schema()
      ORDER BY c.relname
    `;
    return rows.map((row) => row.name.slice('events_'.length).replace('_', '-'));
  }

  async function auditCount(type: 'journal.monthArchived' | 'journal.monthRestored'): Promise<number> {
    return e2e.prisma.event.count({ where: { type } });
  }

  async function finished(): Promise<ArchiveJob> {
    const job = await jobs.wait();
    if (job === null) throw new Error('no archive job');
    return job;
  }

  describe('EventsArchiveMover — один месяц', () => {
    it('перенос не переписывает строки', async () => {
      const before = await rowsOf('events', '2026-01');
      expect(before).toHaveLength(5);

      await mover.archiveMonth('2026-01', null);

      expect(await rowsOf('events', '2026-01')).toEqual([]);
      expect(await rowsOf('events_archive', '2026-01')).toEqual(before);
      expect(e2e.get(EventsArchiveState).boundary()).toEqual(archiveMonthStart('2026-02'));
      const audit = await e2e.prisma.event.findFirstOrThrow({ where: { type: 'journal.monthArchived' } });
      expect(audit.summary).toBe('Месяц январь 2026 перенесён в архив');
      // Автор — система: автоархив и этот вызов без оператора.
      expect(audit.actorUserId).toBeNull();
    });

    it('возврат возвращает те же строки', async () => {
      const archived = await rowsOf('events_archive', '2026-01');

      await mover.restoreMonth('2026-01', null);

      expect(await rowsOf('events_archive', '2026-01')).toEqual([]);
      expect(await rowsOf('events', '2026-01')).toEqual(archived);
      expect(e2e.get(EventsArchiveState).boundary()).toBeNull();
      expect((await e2e.prisma.event.findFirstOrThrow({ where: { type: 'journal.monthRestored' } })).summary).toBe(
        'Месяц январь 2026 возвращён из архива',
      );
    });

    it('аудит в одной транзакции с переносом: сбой ATTACH — нет ни переноса, ни записи', async () => {
      const audits = await auditCount('journal.monthArchived');
      const attach = spyOn(mover as never as { attachPartition: () => Promise<void> }, 'attachPartition').mockImplementationOnce(
        async () => {
          throw new Error('attach failed');
        },
      );
      try {
        await expectRejects(() => mover.archiveMonth('2026-01', null));
      } finally {
        attach.mockRestore();
      }

      expect(await rowsOf('events', '2026-01')).toHaveLength(5);
      expect(await archivedMonths()).toEqual([]);
      expect(await auditCount('journal.monthArchived')).toBe(audits);
    });

    it('перенос не ждёт длинный запрос дольше lock_timeout', async () => {
      // Второе соединение держит ACCESS SHARE на events: отчёт, который ещё читает журнал.
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holder = e2e.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM events LIMIT 1`;
          locked();
          await released;
        },
        { timeout: 30_000 },
      );
      await lockTaken;

      const startedAt = Date.now();
      try {
        const error = await expectRejects(() => mover.archiveMonth('2026-01', null));
        expect((error as { code?: string }).code).toBe('storage.archiveLockTimeout');
      } finally {
        release();
        await holder;
      }
      const elapsed = Date.now() - startedAt;
      // Пять попыток по lock_timeout и четыре паузы — и не больше: очередь за отчётом не выстраивается.
      expect(elapsed).toBeGreaterThanOrEqual(5 * MOVE_OPTIONS.lockTimeoutMs + 4 * MOVE_OPTIONS.retryDelayMs - 50);
      expect(elapsed).toBeLessThan(10_000);
      expect(await rowsOf('events', '2026-01')).toHaveLength(5);
      expect(await archivedMonths()).toEqual([]);
    });
  });

  describe('API и задача', () => {
    it('права: POST с system.view — 403; GET задачи с system.view — 200', async () => {
      const viewer = await e2e.operator(['system.view']);
      expect((await viewer.post('/storage/events-archive/archive', { before: '2026-03' })).status).toBe(403);
      expect((await viewer.post('/storage/events-archive/restore', { from: '2026-01' })).status).toBe(403);
      const job = await viewer.get<ArchiveJob | null>('/storage/events-archive/job');
      expect(job.status).toBe(200);
      expect(job.body).toBeNull();
    });

    it('GET /events-archive/state без сессии — 401, с любой сессией — 200', async () => {
      expect((await e2e.anonymous().get('/events-archive/state')).status).toBe(401);
      const anyone = await e2e.operator([]);
      const res = await anyone.get<EventsArchiveStateResponse>('/events-archive/state');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ boundary: null });
    });

    it('месяц не в виде ГГГГ-ММ — 400', async () => {
      expect((await e2e.superadmin().post('/storage/events-archive/archive', { before: '2026-3' })).status).toBe(400);
    });

    it('storage.archiveTooRecent — текущий и прошлый месяц не переносятся', async () => {
      for (const before of ['2026-11', '2026-12']) {
        const res = await e2e.superadmin().post<ErrorResponse>('/storage/events-archive/archive', { before });
        expect(res.status).toBe(422);
        expect(res.body.code).toBe('storage.archiveTooRecent');
        expect(res.body.params).toMatchObject({ minMonth: '2026-10', latestName: 'сентябрь 2026' });
        expect(res.body.fieldErrors?.before).toBeString();
      }
    });

    it('storage.archiveNothingToMove — возвращать нечего', async () => {
      const res = await e2e.superadmin().post<ErrorResponse>('/storage/events-archive/restore', { from: '2026-01' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('storage.archiveNothingToMove');
    });

    it('архив — самые старые месяцы подряд', async () => {
      const keeper = await e2e.operator(['system.storage']);
      const started = await keeper.post<ArchiveJob>('/storage/events-archive/archive', { before: '2026-03' });
      expect(started.status).toBe(202);
      expect(started.body).toMatchObject({ kind: 'archive', months: ['2026-01', '2026-02'], status: 'running' });
      expect((await finished()).status).toBe('done');
      expect(await archivedMonths()).toEqual(['2026-01', '2026-02']);
      expect((await keeper.get<EventsArchiveStateResponse>('/events-archive/state')).body).toEqual({ boundary: '2026-03-01' });

      // Суперадмин возвращает «с февраля» — в архиве остаётся январь.
      const restore = await e2e.superadmin().post<ArchiveJob>('/storage/events-archive/restore', { from: '2026-02' });
      expect(restore.status).toBe(202);
      expect(restore.body.months).toEqual(['2026-02']);
      expect((await finished()).status).toBe('done');
      expect(await archivedMonths()).toEqual(['2026-01']);

      // Автоархив 9 месяцев держит в архиве всё раньше февраля 2026: январь не вернуть.
      await setStorageSettings(e2e, { eventsArchiveAfterMonths: 9 });
      await auto.settled();
      await jobs.wait();
      const below = await e2e.superadmin().post<ErrorResponse>('/storage/events-archive/restore', { from: '2026-01' });
      expect(below.status).toBe(409);
      expect(below.body.code).toBe('storage.restoreBelowAutoArchive');
      expect(below.body.params).toMatchObject({ autoBoundary: '2026-02' });
      expect(await archivedMonths()).toEqual(['2026-01']);

      await setStorageSettings(e2e, { eventsArchiveAfterMonths: null });
      await auto.settled();
      expect((await e2e.superadmin().post('/storage/events-archive/restore', { from: '2026-01' })).status).toBe(202);
      await finished();
      expect(await archivedMonths()).toEqual([]);
    });

    it('задача: месяц — кадр storage.archiveProgress, итог done; второй start во время первого — archiveBusy', async () => {
      const publish = spyOn(e2e.get(TransientEventsPublisher), 'publish');
      try {
        const job = await jobs.start({ kind: 'archive', before: '2026-03' }, null);
        expect(job.months).toEqual(['2026-01', '2026-02']);
        const busy = await e2e.superadmin().post<ErrorResponse>('/storage/events-archive/restore', { from: '2026-01' });
        expect(busy.status).toBe(409);
        expect(busy.body.code).toBe('storage.archiveBusy');

        const done = await finished();
        expect(done).toMatchObject({ status: 'done', done: 2, current: null });
        expect(done.finishedAt).toBeString();
        const progress = publish.mock.calls.map(([signal]) => signal).filter((signal) => signal.type === 'storage.archiveProgress');
        expect(progress).toEqual([
          { type: 'storage.archiveProgress', progress: { done: 1, total: 2, month: '2026-01' } },
          { type: 'storage.archiveProgress', progress: { done: 2, total: 2, month: '2026-02' } },
        ]);
      } finally {
        publish.mockRestore();
      }
    });

    it('обзор и задача: архив, граница и последняя задача', async () => {
      const overview = await e2e.superadmin().get<StorageOverview>('/storage');
      expect(overview.status).toBe(200);
      expect(overview.body.database.boundary).toBe('2026-03-01');
      expect(overview.body.database.archive).toMatchObject({ oldestMonth: '2026-01', newestMonth: '2026-02' });
      expect(overview.body.database.events.oldestMonth).toBe('2026-03');
      // Месяцы с оценкой строк — для итога окна переноса и возврата (шаг 238).
      expect(overview.body.database.archive?.months.map((item) => item.month)).toEqual(['2026-01', '2026-02']);
      expect(overview.body.database.events.months[0]?.month).toBe('2026-03');
      expect(overview.body.job).toMatchObject({ kind: 'archive', status: 'done', months: ['2026-01', '2026-02'] });
      expect((await e2e.superadmin().get<ArchiveJob>('/storage/events-archive/job')).body.id).toBe(overview.body.job!.id);
    });

    it('предпросмотр: что унёс бы автоархив с новым сроком', async () => {
      const settings = (await e2e.superadmin().get<Record<string, unknown>>('/storage/settings')).body;
      const { updatedAt: _updatedAt, updatedBy: _updatedBy, ...values } = settings;
      // Ноябрь 2026, срок 8 месяцев: уходят месяцы раньше марта 2026 — их уже нет в оперативном; 6 — раньше мая.
      const preview = await e2e.superadmin().post<StoragePreview>('/storage/settings/preview', {
        ...values,
        eventsArchiveAfterMonths: 6,
      });
      expect(preview.status).toBe(200);
      expect(preview.body.archive?.months).toEqual(['2026-03', '2026-04']);
      expect(preview.body.archive?.estimatedRows).toBeGreaterThanOrEqual(0);
    });

    it('задача: сбой на втором месяце — failed, первый перенесён', async () => {
      const real = mover.restoreMonth.bind(mover);
      let calls = 0;
      const restore = spyOn(mover, 'restoreMonth').mockImplementation(async (month, actor) => {
        calls += 1;
        if (calls === 2) throw new Error('disk failure');
        return real(month, actor);
      });
      try {
        await jobs.start({ kind: 'restore', from: '2026-01' }, null);
        const failed = await finished();
        expect(failed).toMatchObject({ status: 'failed', done: 1, current: '2026-01' });
        expect(failed.error?.code).toBe('common.internal');
      } finally {
        restore.mockRestore();
      }
      expect(await archivedMonths()).toEqual(['2026-01']);

      // Возврат до конца — для автоархива ниже.
      await jobs.start({ kind: 'restore', from: '2026-01' }, null);
      expect((await finished()).status).toBe('done');
      expect(await archivedMonths()).toEqual([]);
    });
  });

  describe('автоархив', () => {
    it('срок выключен (null) — ночью ничего', async () => {
      now = new Date(2026, 10, 10, 3, 0);
      expect(await auto.check()).toBeNull();
      expect(await archivedMonths()).toEqual([]);
    });

    it('смена срока — запуск сразу, без ночного окна', async () => {
      now = new Date(2026, 10, 10, 14, 0);
      // Ноябрь 2026 − 8 месяцев = март 2026: январь и февраль целиком старше.
      await setStorageSettings(e2e, { eventsArchiveAfterMonths: 8 });
      await auto.settled();
      const job = await finished();
      expect(job).toMatchObject({ kind: 'archive', status: 'done', actor: null, months: ['2026-01', '2026-02'] });
      expect(await archivedMonths()).toEqual(['2026-01', '2026-02']);
    });

    it('срок 8 месяцев: 14:00 — нет; 03:00 — переносит месяцы старше', async () => {
      // Декабрь: граница сдвинулась на апрель, март ждёт ночи.
      now = new Date(2026, 11, 10, 14, 0);
      expect(await auto.check()).toBeNull();
      expect(await archivedMonths()).toEqual(['2026-01', '2026-02']);

      now = new Date(2026, 11, 10, 3, 0);
      expect((await auto.check())?.months).toEqual(['2026-03']);
      expect((await finished()).status).toBe('done');
      expect(await archivedMonths()).toEqual(['2026-01', '2026-02', '2026-03']);
      // Тик, которому нечего переносить, задачу не начинает.
      expect(await auto.check()).toBeNull();
    });

    it('сбой задачи автоархива — events.archiveFailing в health до первой удачной', async () => {
      now = new Date(2027, 0, 10, 3, 0);
      const archive = spyOn(mover, 'archiveMonth').mockImplementationOnce(async () => {
        throw new Error('disk failure');
      });
      try {
        await auto.check();
        expect((await finished()).status).toBe('failed');
      } finally {
        archive.mockRestore();
      }
      expect(auto.isFailing).toBe(true);
      expect((await e2e.get(HealthService).check()).problems).toContain('events.archiveFailing');

      expect((await auto.check())?.months).toEqual(['2026-04']);
      expect((await finished()).status).toBe('done');
      expect(auto.isFailing).toBe(false);
      expect((await e2e.get(HealthService).check()).problems).not.toContain('events.archiveFailing');
    });
  });
});
