import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import {
  addDays,
  zonedDateString,
  zonedInstant,
  type DeliveryLogResponse,
  type ReportDeliveryItem,
  type ReportPreset,
  type SaveReportDeliveryInput,
  type SaveReportPresetInput,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { fakeBotToken, startFakeTelegram, type FakeTelegram, type FakeTelegramSent } from '../../../testing/fake-telegram';
import { ClockTrust, type ClockTrustState } from '../../devices/runtime/clock-trust';
import { PermissionsService } from '../../permissions/permissions.service';
import { ReportPdfRenderer } from '../../reports/pdf/report-pdf-renderer';
import { REPORT_CLOCK, REPORT_TIME_ZONE } from '../../reports/report-definition';
import { ReportsService } from '../../reports/reports.service';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';
import { ReportDeliveryScheduler } from './report-delivery-scheduler';

const TZ = 'Europe/Moscow';
const TOKEN = fakeBotToken(800500600, 'd');
const CHAT_ID = 7101;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 09:30 — минута суток. */
const AT_0930 = 9 * 60 + 30;

async function until(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Отчёты по расписанию (шаг 166): фейковый Telegram, тик планировщика
 * вручную, подменённые «сейчас» отчётов (`REPORT_CLOCK`) и доверие к часам
 * сервера (`ClockTrust`). Плановые моменты — в будущем относительно настоящих
 * часов: рассылка действует с момента создания (`updated_at`).
 */
describe('Отчёты по расписанию (e2e)', () => {
  let e2e: E2eApp;
  let telegram: FakeTelegram;
  let owner: E2eClient;
  let ownerId: string;
  let recipientId: string;
  let now = new Date();
  let trusted = true;
  /** Каждому тесту — свой день: плановый момент позже создания рассылки. */
  let dayOffset = 2;

  const scheduler = () => e2e.get(ReportDeliveryScheduler);
  const toChat = (from: number): FakeTelegramSent[] =>
    telegram.sent.slice(from).filter((sent) => sent.chatId === String(CHAT_ID));

  /** 09:30 по Москве на свой день теста. */
  function plannedDay(): Date {
    dayOffset += 1;
    const day = addDays(zonedDateString(new Date(), TZ), dayOffset);
    return zonedInstant(day, AT_0930, TZ);
  }

  async function preset(client: E2eClient, input: SaveReportPresetInput): Promise<ReportPreset> {
    const response = await client.post<ReportPreset>('/report-presets', input);
    expect(response.status).toBe(201);
    return response.body;
  }

  async function delivery(input: Partial<SaveReportDeliveryInput> & { presetId: string }): Promise<ReportDeliveryItem> {
    const response = await owner.post<ReportDeliveryItem>('/report-deliveries', {
      name: `Рассылка ${Math.random().toString(36).slice(2, 8)}`,
      frequency: 'daily',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      time: '09:30',
      format: 'both',
      recipientIds: [recipientId],
      ...input,
    });
    expect(response.status).toBe(201);
    return response.body;
  }

  async function row(id: string) {
    return e2e.prisma.reportDelivery.findUniqueOrThrow({ where: { id } });
  }

  async function tickAt(moment: Date): Promise<void> {
    now = moment;
    await scheduler().tick(moment);
  }

  beforeAll(async () => {
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_reports_bot' });
    const trust = {
      state: (): ClockTrustState => ({ trusted, source: trusted ? 'forced' : null, canConfirm: !trusted }),
    };
    e2e = await createE2eApp('report-deliveries', {
      override: (builder) =>
        builder
          .overrideProvider(TELEGRAM_API_BASE)
          .useValue(telegram.baseUrl)
          .overrideProvider(REPORT_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(REPORT_CLOCK)
          .useValue(() => now)
          .overrideProvider(ClockTrust)
          .useValue(trust),
    });
    const admin = e2e.superadmin();
    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    recipientId = (
      await e2e.prisma.notificationRecipient.create({
        data: { name: 'Директор', channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(CHAT_ID) },
      })
    ).id;

    owner = await e2e.operator(['reports.view', 'notifications.view', 'notifications.manage']);
    const probe = await preset(owner, { name: 'Проба', reportType: 'passages', period: 'yesterday' });
    ownerId = (await e2e.prisma.reportPreset.findUniqueOrThrow({ where: { id: probe.id } })).ownerUserId;
  });

  afterEach(async () => {
    // Через API: планировщик перечитывает рассылки по audit.committed.
    const list = await owner.get<ReportDeliveryItem[]>('/report-deliveries');
    for (const item of list.body) expect((await owner.delete(`/report-deliveries/${item.id}`)).status).toBe(204);
    await scheduler().whenIdle();
    trusted = true;
  });

  afterAll(async () => {
    await e2e?.close();
    await telegram?.stop();
  });

  it('в 9:30 уходит документ с подписью-сводкой, номер документа есть в report_documents с source schedule', async () => {
    const yesterday = await preset(owner, { name: 'Проходы вчера', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    const planned = plannedDay();
    expect(created.nextRunAt).not.toBeNull();
    const from = telegram.sent.length;

    await tickAt(new Date(planned.getTime() + 20_000));
    await until(() => toChat(from).length > 0);

    const [message] = toChat(from);
    expect(message!.method).toBe('sendDocument');
    expect(message!.file?.mime).toBe('application/pdf');
    expect(message!.text).toContain('📊');
    expect(message!.text).toContain('Нет данных');

    const documents = await e2e.prisma.reportDocument.findMany({ where: { source: 'schedule' } });
    expect(documents).toHaveLength(1);
    expect(documents[0]!.generatedByUserId).toBe(ownerId);
    expect(message!.file?.name).toContain('.pdf');

    const stored = await row(created.id);
    expect(stored.lastRunStatus).toBe('ok');
    expect(stored.lastRunAt).toEqual(planned);
    expect(stored.lastErrorCode).toBeNull();

    // Тот же плановый момент второй раз не выполняется.
    await tickAt(new Date(planned.getTime() + 60_000));
    expect(await e2e.prisma.reportDocument.count({ where: { source: 'schedule' } })).toBe(1);
  });

  it('опоздание 45 мин — уходит с пометкой', async () => {
    const notArrived = await preset(owner, { name: 'Не пришли', reportType: 'notArrived', period: 'today' });
    await delivery({ presetId: notArrived.id, format: 'summary' });
    const planned = plannedDay();
    const from = telegram.sent.length;

    await tickAt(new Date(planned.getTime() + 45 * MINUTE));
    await until(() => toChat(from).length > 0);

    const [message] = toChat(from);
    expect(message!.method).toBe('sendMessage');
    expect(message!.text).toContain('Сформирован с опозданием в 10:15');
  });

  it('опоздание 4 ч — skipped с причиной', async () => {
    const yesterday = await preset(owner, { name: 'Проходы 4 ч', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    const planned = plannedDay();
    const from = telegram.sent.length;

    await tickAt(new Date(planned.getTime() + 4 * HOUR));
    await scheduler().whenIdle();

    const stored = await row(created.id);
    expect(stored.lastRunStatus).toBe('skipped');
    expect(stored.lastErrorCode).toBe('reportDelivery.missed');
    expect(stored.lastRunAt).toEqual(planned);
    expect(toChat(from)).toHaveLength(0);

    const list = await owner.get<ReportDeliveryItem[]>('/report-deliveries');
    const item = list.body.find((delivered) => delivered.id === created.id)!;
    expect(item.lastRun?.status).toBe('skipped');
    expect(item.lastRun?.errorMessage).toContain('сервер был выключен');
  });

  it('часы не доверены — не уходит', async () => {
    const yesterday = await preset(owner, { name: 'Проходы без часов', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    const planned = plannedDay();
    const from = telegram.sent.length;
    trusted = false;

    await tickAt(new Date(planned.getTime() + 20_000));
    await tickAt(new Date(planned.getTime() + 50_000));
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(toChat(from)).toHaveLength(0);
    const stored = await row(created.id);
    expect(stored.lastRunAt).toBeNull();
    expect(stored.lastRunStatus).toBeNull();
    // В журнале отправки — «отложено», один раз на плановый момент.
    const log = await owner.get<DeliveryLogResponse>('/notifications/log');
    const postponed = log.body.records.filter(
      (record) => record.source.id === created.id && record.errorCode === 'clockUntrusted',
    );
    expect(postponed).toHaveLength(1);

    // Часам поверили — тот же момент уходит.
    trusted = true;
    await tickAt(new Date(planned.getTime() + 80_000));
    await until(() => toChat(from).length > 0);
    expect((await row(created.id)).lastRunStatus).toBe('ok');
  });

  it('у владельца отняли право — failed ownerNoAccess', async () => {
    const yesterday = await preset(owner, { name: 'Проходы без права', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    const planned = plannedDay();
    const from = telegram.sent.length;

    await e2e.prisma.userPermission.deleteMany({ where: { userId: ownerId, permission: 'reports.view' } });
    e2e.get(PermissionsService).invalidate(ownerId);
    try {
      await tickAt(new Date(planned.getTime() + 20_000));
      await scheduler().whenIdle();

      const stored = await row(created.id);
      expect(stored.lastRunStatus).toBe('failed');
      expect(stored.lastErrorCode).toBe('reportDelivery.ownerNoAccess');
      expect(toChat(from)).toHaveLength(0);
      const log = await owner.get<DeliveryLogResponse>('/notifications/log');
      expect(
        log.body.records.some(
          (record) =>
            record.source.id === created.id &&
            record.outcome === 'failed' &&
            record.errorCode === 'reportDelivery.ownerNoAccess',
        ),
      ).toBe(true);
    } finally {
      await e2e.prisma.userPermission.create({ data: { userId: ownerId, permission: 'reports.view' } });
      e2e.get(PermissionsService).invalidate(ownerId);
    }
  });

  it('чужой набор при создании — 404', async () => {
    const foreign = await preset(e2e.superadmin(), { name: 'Набор администратора', reportType: 'passages' });
    const response = await owner.post('/report-deliveries', {
      name: 'Чужой набор',
      presetId: foreign.id,
      frequency: 'daily',
      weekdays: [1],
      time: '09:30',
      recipientIds: [recipientId],
    });
    expect(response.status).toBe(404);
    expect(await e2e.prisma.reportDelivery.count({ where: { name: 'Чужой набор' } })).toBe(0);
  });

  it('отправить сейчас не меняет last_run', async () => {
    const yesterday = await preset(owner, { name: 'Проходы сейчас', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    now = new Date();
    const from = telegram.sent.length;
    const documentsBefore = await e2e.prisma.reportDocument.count({ where: { source: 'schedule' } });

    expect((await owner.post(`/report-deliveries/${created.id}/run`)).status).toBe(202);
    await scheduler().whenIdle();
    await until(() => toChat(from).length > 0);

    expect(toChat(from)[0]!.method).toBe('sendDocument');
    expect(await e2e.prisma.reportDocument.count({ where: { source: 'schedule' } })).toBe(documentsBefore + 1);
    const stored = await row(created.id);
    expect(stored.lastRunAt).toBeNull();
    expect(stored.lastRunStatus).toBeNull();
  });

  it('рассылка просит пул фоновых потоков с приоритетом background (ADR-0050)', async () => {
    const yesterday = await preset(owner, { name: 'Проходы фоном', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id });
    now = new Date();
    const from = telegram.sent.length;
    const render = spyOn(e2e.get(ReportPdfRenderer), 'render');
    try {
      expect((await owner.post(`/report-deliveries/${created.id}/run`)).status).toBe(202);
      await scheduler().whenIdle();
      await until(() => toChat(from).length > 0);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0]![2].priority).toBe('background');
    } finally {
      render.mockRestore();
    }
  });

  it('рассылка набора с «+ архивные события» строит отчёт с архивом', async () => {
    const withArchive = await preset(owner, {
      name: 'Проходы с архивом',
      reportType: 'passages',
      period: 'yesterday',
      includeArchive: true,
    });
    const created = await delivery({ presetId: withArchive.id });
    const document = spyOn(e2e.get(ReportsService), 'document');
    try {
      now = new Date();
      const from = telegram.sent.length;
      expect((await owner.post(`/report-deliveries/${created.id}/run`)).status).toBe(202);
      await scheduler().whenIdle();
      await until(() => toChat(from).length > 0);

      expect(document).toHaveBeenCalledTimes(1);
      const [type, query] = document.mock.calls[0]!;
      expect(type).toBe('passages');
      expect(query.archive).toBe(true);
    } finally {
      document.mockRestore();
    }
  });

  it('формат summary — без документа', async () => {
    const yesterday = await preset(owner, { name: 'Проходы сводкой', reportType: 'passages', period: 'yesterday' });
    const created = await delivery({ presetId: yesterday.id, format: 'summary' });
    const planned = plannedDay();
    const from = telegram.sent.length;
    const documentsBefore = await e2e.prisma.reportDocument.count();

    await tickAt(new Date(planned.getTime() + 20_000));
    await until(() => toChat(from).length > 0);

    const [message] = toChat(from);
    expect(message!.method).toBe('sendMessage');
    expect(message!.file).toBeNull();
    expect(message!.text).toContain('Проходы за период');
    expect(await e2e.prisma.reportDocument.count()).toBe(documentsBefore);
    expect((await row(created.id)).lastRunStatus).toBe('ok');
  });

  it('удаление набора удаляет рассылку', async () => {
    const doomed = await preset(owner, { name: 'Удаляемый набор', reportType: 'passages' });
    const created = await delivery({ presetId: doomed.id });

    expect((await owner.delete(`/report-presets/${doomed.id}`)).status).toBe(204);

    expect(await e2e.prisma.reportDelivery.count({ where: { id: created.id } })).toBe(0);
    const list = await owner.get<ReportDeliveryItem[]>('/report-deliveries');
    expect(list.body.some((item) => item.id === created.id)).toBe(false);
  });
});
