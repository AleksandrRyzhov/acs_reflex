import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  dueRun,
  formatDocumentNumber,
  formatTimeOfDay,
  NOTIFICATION_MESSAGES,
  presetToReportQuery,
  REPORT_CATALOG,
  REPORT_MESSAGES,
  summarizeReport,
  zonedMinuteOfDay,
  type NotificationChannel,
  type NotificationContent,
  type ReportDeliveryFormat,
  type ReportResult,
  type ReportType,
} from '@reflex/shared';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { PrismaService } from '../../../database/prisma.service';
import { ClockTrust } from '../../devices/runtime/clock-trust';
import { PermissionsService } from '../../permissions/permissions.service';
import { adjustResult, ReportDocumentsService } from '../../reports/documents/report-documents.service';
import { ReportPresetsRepository } from '../../reports/presets/report-presets.repository';
import { toReportPreset } from '../../reports/presets/report-presets.service';
import { REPORT_CLOCK, REPORT_TIME_ZONE, type ReportClock } from '../../reports/report-definition';
import { ReportsService } from '../../reports/reports.service';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import type { OutgoingNotification } from '../delivery/delivery-types';
import { NotificationOutbox, type RecipientNote } from '../delivery/notification-outbox';
import {
  deliverySchedule,
  ReportDeliveriesRepository,
  type ReportDeliveryRow,
  type ReportDeliveryScheduleRow,
} from './report-deliveries.repository';

/** Тик планировщика (шаг 166). */
export const REPORT_DELIVERY_TICK_MS = 30_000;
/** Плановый момент старше — не догоняется: `skipped` / `reportDelivery.missed`. */
export const REPORT_DELIVERY_CATCH_UP_MS = 3 * 60 * 60_000;
/** Лимитер отчётов занят — повтор не раньше чем через столько. */
export const REPORT_DELIVERY_BUSY_RETRY_MS = 60_000;
/**
 * Запуск позже планового на столько — «с опозданием»: отчёт «на сейчас» получает
 * пометку в подзаголовке. Меньше — обычная задержка тика (до 30 с) и очереди.
 */
export const REPORT_DELIVERY_LATE_MS = 5 * 60_000;

/** Планировщик в тестах выключен (как фоновая работа с устройствами): тест зовёт `tick(now)` сам. */
export const REPORT_DELIVERY_SCHEDULER_ENABLED = Symbol('REPORT_DELIVERY_SCHEDULER_ENABLED');

/** Типы журнала, после которых рассылки перечитываются из БД. */
const RELOAD_PREFIXES = ['reportDelivery.', 'reportPreset.'] as const;

interface Job {
  readonly deliveryId: string;
  /** Плановый момент; `null` — «Отправить сейчас» (вне расписания, `last_run_*` не меняется). */
  readonly planned: Date | null;
  /** Раньше этого момента не начинать: лимитер отчётов был занят. */
  notBefore: number;
}

/** Отчёт не построен: код ошибки — в `last_error_code` и журнал отправки. */
class RunFailure {
  constructor(readonly code: string) {}
}

/**
 * Отчёты по расписанию (шаг 166, ADR-0032, п. 5). Раз в 30 с для каждой
 * включённой рассылки — `dueRun`: плановый момент старше 3 ч пропускается,
 * при недоверенных часах сервера (ADR-0014) ничего не запускается, иначе
 * рассылка встаёт в очередь в памяти. Очередь выполняется **по одной**, под
 * общим лимитером отчётов (ADR-0029, п. 5): «занят» — повтор через 60 с.
 *
 * Выполнение — с текущими правами владельца набора; PDF — документ
 * `report_documents` с `source: 'schedule'` и подпись-сводка — каждому
 * активному получателю через общую очередь доставки (`priority: bulk`). В БД на
 * запуск — документ и одна отметка `last_run_*`; журнал отправки — в памяти.
 */
@Injectable()
export class ReportDeliveryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportDeliveryScheduler.name);
  private schedules: ReportDeliveryScheduleRow[] | null = null;
  private readonly jobs: Job[] = [];
  /** Плановые запуски в очереди или в работе — повторно не ставятся. */
  private readonly queued = new Set<string>();
  /** «Отложено: часы сервера не подтверждены» — одна запись журнала на плановый момент. */
  private readonly postponed = new Set<string>();
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly unsubscribe: Unsubscribe;
  private loadFailed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: ReportDeliveriesRepository,
    private readonly presets: ReportPresetsRepository,
    private readonly permissions: PermissionsService,
    private readonly reports: ReportsService,
    private readonly documents: ReportDocumentsService,
    private readonly delivery: NotificationOutbox,
    private readonly trust: ClockTrust,
    private readonly transient: TransientEventsPublisher,
    @Inject(REPORT_TIME_ZONE) private readonly timeZone: string,
    @Inject(REPORT_CLOCK) private readonly clock: ReportClock,
    @Inject(REPORT_DELIVERY_SCHEDULER_ENABLED) private readonly enabled: boolean,
    domainEvents: DomainEventsService,
  ) {
    this.unsubscribe = domainEvents.on('audit.committed', ({ entries }) => {
      if (entries.some((entry) => RELOAD_PREFIXES.some((prefix) => entry.type.startsWith(prefix)))) {
        this.schedules = null;
      }
    });
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.tick(this.clock()), REPORT_DELIVERY_TICK_MS);
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    this.unsubscribe();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.chain;
  }

  /** Один проход планировщика на момент `now`: найти, что пора, и выполнить очередь. */
  tick(now: Date): Promise<void> {
    return this.enqueueWork(async () => {
      await this.schedule(now);
      await this.drain(now);
    });
  }

  /** «Отправить сейчас»: в общую очередь, выполнение — сразу, если очередь свободна. */
  runNow(deliveryId: string): void {
    this.jobs.push({ deliveryId, planned: null, notBefore: 0 });
    void this.enqueueWork(() => this.drain(this.clock()));
  }

  /** Тестам: дождаться, пока очередь отработает всё, что могла. */
  whenIdle(): Promise<void> {
    return this.chain;
  }

  /** Проходы — строго по одному: тик таймера и «Отправить сейчас» не пересекаются. */
  private enqueueWork(work: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(work).catch((error: unknown) => {
      this.logger.error(`Report delivery pass failed: ${error instanceof Error ? error.name : 'unknown'}`);
    });
    return this.chain;
  }

  private async schedule(now: Date): Promise<void> {
    const schedules = await this.load();
    if (schedules === null) return;
    const trusted = this.trust.state().trusted;
    if (trusted) this.postponed.clear();

    for (const row of schedules) {
      const planned = dueRun(deliverySchedule(row), row.lastRunAt, now, this.timeZone);
      if (planned === null || this.queued.has(row.id)) continue;

      // Часам нет доверия — ничего не решаем и не пишем: пропуск «старше 3 ч» по
      // неверным часам записал бы в last_run_at момент из будущего.
      if (!trusted) {
        await this.notePostponed(row, planned);
        continue;
      }
      if (now.getTime() - planned.getTime() > REPORT_DELIVERY_CATCH_UP_MS) {
        await this.record(row, { at: planned, status: 'skipped', errorCode: 'reportDelivery.missed' });
        continue;
      }
      this.queued.add(row.id);
      this.jobs.push({ deliveryId: row.id, planned, notBefore: 0 });
    }
  }

  /** Включённые рассылки — из памяти; после изменений (`audit.committed`) — из БД. Нет БД — прежний снимок. */
  private async load(): Promise<ReportDeliveryScheduleRow[] | null> {
    if (this.schedules !== null) return this.schedules;
    try {
      this.schedules = await this.repository.findSchedules(this.prisma);
      this.loadFailed = false;
    } catch (error) {
      if (!this.loadFailed) this.logger.warn(`Report deliveries not loaded: ${errorName(error)}`);
      this.loadFailed = true;
    }
    return this.schedules;
  }

  private async drain(now: Date): Promise<void> {
    for (let index = 0; index < this.jobs.length; ) {
      const job = this.jobs[index]!;
      if (job.notBefore > now.getTime()) {
        index += 1;
        continue;
      }
      this.jobs.splice(index, 1);
      let retry: boolean;
      try {
        retry = await this.execute(job, now);
      } catch (error) {
        // Нет БД — запуск не потерян: повтор позже, как при занятом лимитере.
        this.logger.warn(`Report delivery postponed: ${errorName(error)}`);
        retry = true;
      }
      if (retry) {
        job.notBefore = now.getTime() + REPORT_DELIVERY_BUSY_RETRY_MS;
        this.jobs.splice(index, 0, job);
        index += 1;
      } else if (job.planned !== null) {
        this.queued.delete(job.deliveryId);
      }
    }
  }

  /** `true` — лимитер отчётов занят, повторить позже. */
  private async execute(job: Job, now: Date): Promise<boolean> {
    const row = await this.repository.findById(this.prisma, job.deliveryId);
    // Удалена или выключена, пока ждала очереди, — плановый запуск отменяется.
    if (!row || (job.planned !== null && !row.enabled)) return false;

    let content: NotificationContent;
    let document: OutgoingNotification['document'];
    try {
      ({ content, document } = await this.build(row, job.planned ?? now, now));
    } catch (error) {
      if (error instanceof AppException && error.code === 'reports.busy') return true;
      const code = error instanceof RunFailure ? error.code : error instanceof AppException ? error.code : 'common.internal';
      if (!(error instanceof RunFailure) && !(error instanceof AppException)) {
        this.logger.error(`Report delivery failed: ${errorName(error)}`);
      }
      this.noteFailure(row, code, now);
      if (job.planned !== null) await this.record(row, { at: job.planned, status: 'failed', errorCode: code });
      return false;
    }

    for (const recipient of activeRecipients(row)) {
      this.delivery.enqueue({
        recipientId: recipient.id,
        content,
        ...(document ? { document } : {}),
        source: sourceOf(row),
        createdAt: now,
      });
    }
    if (job.planned !== null) await this.record(row, { at: job.planned, status: 'ok', errorCode: null });
    return false;
  }

  /**
   * Отчёт с текущими правами владельца → документ (если нужен) и сообщение.
   * Период — относительно планового момента; отчёт «на сейчас» (за сегодня или
   * без периода: «не пришли», присутствие) — на момент запуска, с пометкой
   * «сформирован с опозданием», если запуск опоздал.
   */
  private async build(
    row: ReportDeliveryRow,
    planned: Date,
    now: Date,
  ): Promise<{ content: NotificationContent; document: OutgoingNotification['document'] }> {
    const owner = await this.prisma.user.findUnique({ where: { id: row.preset.ownerUserId } });
    const type = row.preset.reportType;
    if (!owner || !owner.isActive || !Object.hasOwn(REPORT_CATALOG, type)) {
      throw new RunFailure('reportDelivery.ownerNoAccess');
    }
    const reportType = type as ReportType;
    // Права — из БД, а не из сессии: владелец мог их потерять после создания рассылки.
    if (!(await this.permissions.has(owner, REPORT_CATALOG[reportType].permission))) {
      throw new RunFailure('reportDelivery.ownerNoAccess');
    }
    const presetRow = await this.presets.findByIdForOwner(this.prisma, row.preset.id, owner.id);
    if (!presetRow) throw new RunFailure('reportDelivery.ownerNoAccess');
    const preset = toReportPreset(presetRow);
    const query = presetToReportQuery(preset);

    const asOfNow = !hasPeriod(reportType) || preset.period === 'today';
    const late = now.getTime() - planned.getTime() > REPORT_DELIVERY_LATE_MS;
    const options = {
      now: asOfNow ? now : planned,
      generatedAt: now,
      extraSubtitle: asOfNow && late ? [lateLine(now, this.timeZone)] : [],
    };
    const format = row.format as ReportDeliveryFormat;

    let result: ReportResult;
    let document: OutgoingNotification['document'];
    if (format === 'summary') {
      result = adjustResult(await this.reports.run(reportType, query, options.now), options);
    } else {
      const exported = await this.documents.export(
        reportType,
        query,
        owner,
        { trustedOrigin: null },
        'schedule',
        // Рассылка пропускает вперёд оператора у экрана и эвакуационный список (ADR-0050, п. 4).
        { ...options, priority: 'background' },
      );
      result = exported.result;
      document = {
        name: REPORT_MESSAGES.pdf.fileName(result.title, result.period),
        mime: 'application/pdf',
        bytes: exported.bytes,
        // Письмо (шаг 170): «Проверить подлинность: …» — номер и адрес с ключом оригинала, как у QR (ADR-0041).
        verification: {
          number: formatDocumentNumber(exported.number),
          url: this.documents.verificationUrl(exported.number, exported.originalKey),
        },
      };
    }

    const summary = summarizeReport(result);
    const content: NotificationContent = {
      icon: summary.icon,
      title: summary.title,
      // «Только PDF» — подпись из одного заголовка.
      lines: format === 'pdf' ? [] : summary.lines,
      at: now.toISOString(),
      late: false,
      priority: 'bulk',
      trigger: null,
    };
    return { content, document };
  }

  /** Итог планового запуска: одна отметка в строке рассылки и сигнал открытому списку. */
  private async record(
    row: Pick<ReportDeliveryScheduleRow, 'id'>,
    run: { at: Date; status: 'ok' | 'failed' | 'skipped'; errorCode: string | null },
  ): Promise<void> {
    // В снимке — сразу: следующий тик не поставит тот же момент, даже если UPDATE не прошёл.
    const cached = this.schedules?.find((item) => item.id === row.id);
    if (cached) cached.lastRunAt = run.at;
    try {
      await this.repository.recordRun(this.prisma, row.id, run);
    } catch (error) {
      this.logger.warn(`Report delivery run not recorded: ${errorName(error)}`);
      return;
    }
    this.transient.publish({ type: 'reportDelivery.ran' });
  }

  /** «Отложено: часы сервера не подтверждены» — каждому получателю, один раз на плановый момент. */
  private async notePostponed(row: ReportDeliveryScheduleRow, planned: Date): Promise<void> {
    const key = `${row.id}:${planned.getTime()}`;
    if (this.postponed.has(key)) return;
    this.postponed.add(key);
    const full = await this.repository.findById(this.prisma, row.id).catch(() => null);
    if (!full) return;
    const message = noteMessage(full, planned);
    for (const recipient of noteRecipients(full)) this.delivery.note(message, recipient, 'clockUntrusted');
  }

  /** Отчёт не построен — сообщение получателям не уходит, в журнал отправки — запись с кодом. */
  private noteFailure(row: ReportDeliveryRow, code: string, now: Date): void {
    const message = noteMessage(row, now);
    for (const recipient of noteRecipients(row)) this.delivery.note(message, recipient, code, 'failed');
  }
}

/** Отчёт с периодом — в его форме есть поле `period`; без него — снимок «сейчас». */
function hasPeriod(type: ReportType): boolean {
  return (REPORT_CATALOG[type].fields as readonly string[]).includes('period');
}

function lateLine(now: Date, timeZone: string): string {
  return NOTIFICATION_MESSAGES.reportSummary.late(formatTimeOfDay(zonedMinuteOfDay(now, timeZone)));
}

function activeRecipients(row: ReportDeliveryRow) {
  return row.recipients.map(({ recipient }) => recipient).filter((recipient) => recipient.status === 'active');
}

function noteRecipients(row: ReportDeliveryRow): RecipientNote[] {
  return row.recipients.map(({ recipient }) => ({
    id: recipient.id,
    name: recipient.name,
    channel: recipient.channel as NotificationChannel,
  }));
}

function sourceOf(row: Pick<ReportDeliveryRow, 'id' | 'name'>): OutgoingNotification['source'] {
  return { kind: 'delivery', id: row.id, label: NOTIFICATION_MESSAGES.reportSummary.source(row.name) };
}

/** Запись журнала отправки без отправки: что за рассылка — по её названию. */
function noteMessage(row: ReportDeliveryRow, at: Date): OutgoingNotification {
  return {
    recipientId: row.recipients[0]?.recipient.id ?? row.id,
    content: {
      icon: NOTIFICATION_MESSAGES.reportSummary.icon,
      title: row.name,
      lines: [],
      at: at.toISOString(),
      late: false,
      priority: 'bulk',
      trigger: null,
    },
    source: sourceOf(row),
    createdAt: at,
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
