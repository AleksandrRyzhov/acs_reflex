import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  deviceOfflineText,
  deviceOnlineText,
  doorsNotificationText,
  formatErrorMessage,
  healthNotificationText,
  isInsideSchedule,
  loginNotificationText,
  NOTIFICATION_MESSAGES,
  REPORT_MESSAGES,
  reportQuerySchema,
  type DeliveryChannel,
  isMailedHealthProblem,
  type HealthProblem,
  type MailedHealthProblem,
  type JournalEventType,
  type NotificationContent,
  type NotificationPriority,
  type NotificationTextWithIcon,
  type NotificationTrigger,
} from '@reflex/shared';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import type { DomainEventMap } from '../../../common/events/domain-events.map';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { PrismaService } from '../../../database/prisma.service';
import { ReportDocumentsService } from '../../reports/documents/report-documents.service';
import { PresenceService } from '../../reports/presence/presence.service';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { MailDigest } from '../mail/mail-digest';
import { AuditSummariesRepository } from './audit-summaries.repository';
import { RuleIndex, type IndexedDevice, type IndexedRecipient, type IndexedRule, type RuleSnapshot } from './rule-index';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from './router-settings';
import { ServerHealthFeed } from './server-health-feed';

const S = NOTIFICATION_MESSAGES.system;

/** Записи журнала, о которых сообщает `loginFailures`: перебор с одного адреса и перебор одной учётки. */
const LOGIN_TYPES: ReadonlySet<JournalEventType> = new Set<JournalEventType>(['auth.tooManyAttempts', 'auth.accountLocked']);

/**
 * Проблема канала не уходит в этот же канал: «Telegram недоступен» в Telegram
 * не дойдёт (с шага 170 — почтой); проблемы почты (шаг 169) — только в Telegram.
 */
const PROBLEM_CHANNEL: Partial<Record<HealthProblem, DeliveryChannel>> = {
  'telegram.unreachable': 'telegram',
  'telegram.keyMismatch': 'telegram',
  'mail.unreachable': 'email',
  'mail.authFailed': 'email',
  'mail.keyMismatch': 'email',
};

type DoorsCommanded = DomainEventMap['doors.allCommanded'];
type ConnectionChanged = DomainEventMap['device.connectionChanged'];

/** Устройство не на связи: с какого момента, какие правила уже сообщили и кому. */
interface OfflineDevice {
  since: Date;
  readonly firedRules: Set<string>;
  /** Получатель → правило, чьё «не на связи» он получил: ему же уйдёт «снова на связи». */
  readonly notified: Map<string, { readonly rule: IndexedRule; readonly recipient: IndexedRecipient }>;
}

/** Получатель и правило, от имени которого ему уходит сообщение (первое по имени). */
interface Target {
  readonly rule: IndexedRule;
  readonly recipient: IndexedRecipient;
}

/**
 * Системные триггеры (шаг 168; ADR-0032, п. 5–6) — часть маршрутизатора
 * рассылок, у которой источник не строка терминала:
 *
 * - `emergency` — «все двери» (`doors.allCommanded`): сообщение всем
 *   получателям правил; при пожаре — эвакуационный список PDF мимо лимитера
 *   отчётов, не построился за 10 с — текст с числом людей на объекте;
 * - `deviceOffline` — `device.connectionChanged`: таймер на устройство, у
 *   каждого правила свой порог; вернулся после сообщения — «снова на связи»,
 *   раньше порога — тишина. Выключенное и не настроенное — тишина; первые
 *   2 минуты после старта сообщение откладывается;
 * - `loginFailures` — `audit.committed` с блокировкой входа: текст — готовый
 *   `summary` записи журнала;
 * - `serverHealth` — раз в минуту проблемы health: новая и ушедшая — сообщение,
 *   первая проверка после старта только запоминает набор.
 *
 * Один получатель — одно сообщение о событии (первое правило по имени),
 * остальные — «дубль» в журнале отправки. Сводки всплеска здесь нет. Всё — в
 * памяти: перезапуск забывает таймеры, как и ждущих итога датчика (шаг 164).
 */
@Injectable()
export class SystemNotifications implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SystemNotifications.name);
  private startedAt = Date.now();
  /** Связь, вход, сервер, таймер — по одному, по порядку прихода. */
  private chain: Promise<void> = Promise.resolve();
  /** «Все двери» — мимо цепочки: эвакуационный список строится секунды, связь его не ждёт. */
  private readonly running = new Set<Promise<void>>();
  private readonly offline = new Map<string, OfflineDevice>();
  /** Проблемы сервера на прошлой проверке; `null` — проверки ещё не было. */
  private healthKnown: ReadonlySet<MailedHealthProblem> | null = null;
  private readonly healthAnnounced = new Set<MailedHealthProblem>();
  private readonly healthGoneAt = new Map<MailedHealthProblem, number>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private failing = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: RuleIndex,
    private readonly outbox: NotificationOutbox,
    private readonly domainEvents: DomainEventsService,
    private readonly documents: ReportDocumentsService,
    private readonly presence: PresenceService,
    private readonly audits: AuditSummariesRepository,
    private readonly health: ServerHealthFeed,
    private readonly digest: MailDigest,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  onModuleInit(): void {
    this.startedAt = Date.now();
    this.unsubscribes.push(
      this.domainEvents.on('doors.allCommanded', (event) => this.track(this.doors(event))),
      this.domainEvents.on('device.connectionChanged', (event) => void this.enqueueWork(() => this.connection(event))),
      this.domainEvents.on('audit.committed', ({ entries }) => {
        const keys = entries.filter((entry) => LOGIN_TYPES.has(entry.type)).map((entry) => entry.eventKey);
        if (keys.length > 0) void this.enqueueWork(() => this.logins(keys));
      }),
    );
    this.tickTimer = setInterval(() => void this.tick(), this.settings.tickMs);
    this.tickTimer.unref?.();
    this.healthTimer = setInterval(() => void this.checkHealth(), this.settings.healthIntervalMs);
    this.healthTimer.unref?.();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.tickTimer = null;
    this.healthTimer = null;
  }

  /** «Не на связи», срок которого наступил к `now`. Таймер зовёт раз в `tickMs`; тест — с моментом в будущем. */
  tick(now: number = Date.now()): Promise<void> {
    return this.enqueueWork(() => this.processOffline(now));
  }

  /** Проверка проблем сервера. Таймер — раз в `healthIntervalMs`; тест — сам. */
  checkHealth(now: number = Date.now()): Promise<void> {
    return this.enqueueWork(() => this.processHealth(now));
  }

  /** Всё начатое закончено (тесты). */
  async whenIdle(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
    await this.chain;
  }

  private track(work: Promise<void>): void {
    const tracked = work
      .catch((error: unknown) => this.logger.error(`Emergency notification failed: ${(error as Error)?.name ?? 'unknown'}`))
      .finally(() => this.running.delete(tracked));
    this.running.add(tracked);
  }

  private enqueueWork(work: () => Promise<void>): Promise<void> {
    const run = this.chain.then(async () => {
      if (this.stopped) return;
      try {
        await work();
        if (this.failing) this.logger.log('System notifications recovered');
        this.failing = false;
      } catch (error) {
        // Нет БД: событие теряется — как и пропущенные, пока процесс лежал (ADR-0032, п. 6).
        if (!this.failing) this.logger.error(`System notifications failed: ${(error as Error)?.name ?? 'unknown'}`);
        this.failing = true;
      }
    });
    this.chain = run;
    return run;
  }

  // --- «Все двери» ---

  private async doors(event: DoorsCommanded): Promise<void> {
    const snapshot = await this.index.snapshot();
    const targets = this.targets(snapshot, 'emergency', event.at, () => true);
    if (targets.length === 0) return;

    const actor = await this.prisma.user.findUnique({ where: { id: event.actorUserId } });
    let extraLines: string[] = [];
    let document: OutgoingNotification['document'];
    if (event.command === 'holdOpen') ({ extraLines, document } = await this.evacuation(actor));

    const text = doorsNotificationText({
      command: event.command,
      actorName: actor?.displayName ?? S.unknownActor,
      accepted: event.accepted,
      total: event.accepted + event.failed,
      at: event.at,
      timeZone: this.timeZone,
      extraLines,
    });
    this.send(targets, toContent(text, event.at, 'alarm', 'emergency'), document);
  }

  /**
   * Эвакуационный список (шаг 145) — один документ на все правила, автор —
   * оператор команды, мимо лимитера отчётов. Не успел за `evacuationTimeoutMs`
   * или не построился — строка с числом людей и причиной; документ, если всё
   * же достроится, остаётся в `report_documents` (его выдача уже записана).
   */
  private async evacuation(
    actor: Awaited<ReturnType<PrismaService['user']['findUnique']>>,
  ): Promise<{ extraLines: string[]; document: OutgoingNotification['document'] }> {
    let reason: string;
    if (actor === null) {
      reason = formatErrorMessage('common.internal');
    } else {
      const work = this.documents.export(
        'evacuation',
        reportQuerySchema.parse({}),
        actor,
        { trustedOrigin: null },
        'manual',
        { bypassLimiter: true },
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), this.settings.evacuationTimeoutMs);
      });
      try {
        const exported = await Promise.race([work, timeout]);
        if (exported !== null) {
          return {
            extraLines: [S.inside(exported.result.rowCount)],
            document: {
              name: REPORT_MESSAGES.pdf.fileName(exported.result.title, exported.result.period),
              mime: 'application/pdf',
              bytes: exported.bytes,
            },
          };
        }
        // Сборка продолжается без нас: её ошибка уже никому не нужна.
        work.catch(() => undefined);
        reason = S.evacuationSlow(Math.ceil(this.settings.evacuationTimeoutMs / 1000));
      } catch (error) {
        if (!(error instanceof AppException)) this.logger.error(`Evacuation list failed: ${(error as Error)?.name ?? 'unknown'}`);
        reason = error instanceof AppException ? error.message : formatErrorMessage('common.internal');
      } finally {
        clearTimeout(timer);
      }
    }
    let count: number | null = null;
    try {
      count = (await this.presence.summary()).total;
    } catch {
      // Нет и числа: «На объекте: нет данных».
    }
    return { extraLines: [S.evacuationFailed(S.inside(count), reason)], document: undefined };
  }

  // --- Связь терминалов ---

  private async connection({ deviceId, online, at }: ConnectionChanged): Promise<void> {
    if (!online) {
      if (!this.offline.has(deviceId)) this.offline.set(deviceId, { since: at, firedRules: new Set(), notified: new Map() });
      return;
    }
    const downtime = this.offline.get(deviceId);
    this.offline.delete(deviceId);
    // Вернулся раньше порога — сообщать не о чем.
    if (!downtime || downtime.notified.size === 0) return;
    const device = (await this.index.snapshot()).device(deviceId);
    const text = deviceOnlineText({ deviceName: device?.name ?? '', since: downtime.since, backAt: at });
    const content = toContent(text, at, 'normal', 'deviceOffline');
    for (const { rule, recipient } of downtime.notified.values()) {
      this.route({ recipientId: recipient.id, content, source: ruleSource(rule), createdAt: at }, rule, recipient);
    }
  }

  private async processOffline(now: number): Promise<void> {
    if (this.offline.size === 0) return;
    const snapshot = await this.index.snapshot();
    const rules = snapshot.rulesFor('deviceOffline');
    for (const [deviceId, downtime] of this.offline) {
      const device = snapshot.device(deviceId);
      if (!device) {
        // Удалено — его связь больше ничья.
        this.offline.delete(deviceId);
        continue;
      }
      if (!device.enabled || !device.configured) {
        // Выключено оператором или не настроено — тишина; включили — отсчёт заново.
        downtime.since = new Date(now);
        continue;
      }
      for (const rule of rules) {
        if (downtime.firedRules.has(rule.id) || !matchesPlace(rule, deviceId, device)) continue;
        // Первые минуты после старта все подключаются заново: сообщение — не раньше их конца.
        const due = Math.max(downtime.since.getTime() + rule.offlineMinutes * 60_000, this.startedAt + this.settings.startupQuietMs);
        if (now < due) continue;
        if (rule.schedule && !isInsideSchedule(rule.schedule, new Date(now), this.timeZone)) continue;
        downtime.firedRules.add(rule.id);
        const text = deviceOfflineText({ deviceName: device.name, since: downtime.since, now: new Date(now), timeZone: this.timeZone });
        const content = toContent(text, downtime.since, 'alarm', 'deviceOffline');
        for (const recipient of rule.recipients) {
          const message: OutgoingNotification = { recipientId: recipient.id, content, source: ruleSource(rule), createdAt: new Date(now) };
          // Порог второго правила — не новое событие: получатель уже знает (шаг 164, «одно сообщение»).
          if (downtime.notified.has(recipient.id)) {
            this.outbox.note(message, recipient, 'duplicate');
            continue;
          }
          downtime.notified.set(recipient.id, { rule, recipient });
          this.route(message, rule, recipient);
        }
      }
    }
  }

  // --- Входы в систему ---

  private async logins(keys: readonly AuditCommittedEntry['eventKey'][]): Promise<void> {
    const snapshot = await this.index.snapshot();
    if (snapshot.rulesFor('loginFailures').length === 0) return;
    for (const row of await this.audits.findByKeys(this.prisma, keys)) {
      const targets = this.targets(snapshot, 'loginFailures', row.occurredAt, () => true);
      const text = loginNotificationText({ summary: row.summary, at: row.occurredAt, timeZone: this.timeZone });
      this.send(targets, toContent(text, row.occurredAt, 'alarm', 'loginFailures'));
    }
  }

  // --- Состояние сервера ---

  private async processHealth(now: number): Promise<void> {
    const reading = this.health.problems(new Date(now));
    if (reading === null) return;
    // Прогноз заполнения карты в рассылку не идёт — его видит администратор (HEALTH_PROBLEMS_NOT_MAILED).
    const current = new Set((await reading).filter(isMailedHealthProblem));
    const known = this.healthKnown;
    this.healthKnown = current;
    // Первая проверка после старта только запоминает: иначе каждый перезапуск — рассылка о старых проблемах.
    if (known === null) return;

    const changes: { problem: MailedHealthProblem; resolved: boolean }[] = [];
    for (const problem of current) {
      if (known.has(problem)) continue;
      const goneAt = this.healthGoneAt.get(problem);
      // Вернулась вскоре после устранения — без сообщения (и без «устранено» потом).
      if (goneAt !== undefined && now - goneAt < this.settings.healthRepeatQuietMs) continue;
      this.healthAnnounced.add(problem);
      changes.push({ problem, resolved: false });
    }
    for (const problem of known) {
      if (current.has(problem)) continue;
      this.healthGoneAt.set(problem, now);
      if (this.healthAnnounced.delete(problem)) changes.push({ problem, resolved: true });
    }
    if (changes.length === 0) return;

    const snapshot = await this.index.snapshot();
    const at = new Date(now);
    for (const { problem, resolved } of changes) {
      const channel = PROBLEM_CHANNEL[problem];
      const targets = this.targets(snapshot, 'serverHealth', at, (recipient) => recipient.channel !== channel);
      this.send(targets, toContent(healthNotificationText(problem, resolved), at, 'normal', 'serverHealth'));
    }
  }

  // --- Общее ---

  /**
   * Получатели правил триггера, активных в момент `at`: каждому — одно
   * сообщение от первого по имени правила, остальным правилам — «дубль».
   */
  private targets(
    snapshot: RuleSnapshot,
    trigger: NotificationTrigger,
    at: Date,
    accepts: (recipient: IndexedRecipient) => boolean,
  ): Target[] {
    const targets = new Map<string, Target>();
    for (const rule of snapshot.rulesFor(trigger)) {
      if (rule.schedule && !isInsideSchedule(rule.schedule, at, this.timeZone)) continue;
      for (const recipient of rule.recipients) {
        if (!accepts(recipient) || targets.has(recipient.id)) continue;
        targets.set(recipient.id, { rule, recipient });
      }
    }
    return [...targets.values()];
  }

  private send(targets: readonly Target[], content: NotificationContent, document?: OutgoingNotification['document']): void {
    const createdAt = new Date();
    for (const { rule, recipient } of targets) {
      this.route(
        { recipientId: recipient.id, content, ...(document ? { document } : {}), source: ruleSource(rule), createdAt },
        rule,
        recipient,
      );
    }
  }

  /** Почте со сводкой — в сводку (шаг 170; пожар — всегда сразу), остальным — в очередь. */
  private route(message: OutgoingNotification, rule: IndexedRule, recipient: IndexedRecipient): void {
    this.digest.route(message, rule, recipient, {
      at: new Date(message.content.at),
      icon: message.content.icon,
      event: message.content.title,
      door: null,
      direction: null,
    });
  }
}

/** Двери и зоны правила: зона — внутренняя или внешняя зона двери. Пустой фильтр — «любые». */
export function matchesPlace(rule: IndexedRule, deviceId: string, device: IndexedDevice): boolean {
  if (rule.deviceIds && !rule.deviceIds.has(deviceId)) return false;
  if (rule.territoryIds && !device.territoryIds.some((id) => rule.territoryIds!.has(id))) return false;
  return true;
}

function toContent(
  text: NotificationTextWithIcon,
  at: Date,
  priority: NotificationPriority,
  trigger: NotificationTrigger,
): NotificationContent {
  return { icon: text.icon, title: text.title, lines: text.lines, at: at.toISOString(), late: false, priority, trigger };
}

function ruleSource(rule: IndexedRule): OutgoingNotification['source'] {
  return { kind: 'rule', id: rule.id, label: rule.name };
}
