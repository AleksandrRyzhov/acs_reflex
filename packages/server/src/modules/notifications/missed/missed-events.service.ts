import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { NOTIFICATION_MESSAGES, NOTIFICATION_TRIGGERS } from '@reflex/shared';
import type { CommittedTerminalRow } from '../../../common/events/domain-events.map';
import { PrismaService } from '../../../database/prisma.service';
import { PassagePhotoStorage, passagePhotoKeyOfRow } from '../../devices/events/passage-photo-storage';
import { PersonasRepository } from '../../personas/personas.repository';
import { TerritoriesRepository } from '../../territories/territories.repository';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import {
  formatBurstLine,
  formatNotification,
  type NotificationEvent,
  type TerminalTrigger,
} from '../router/format-notification';
import {
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from '../router/router-settings';
import { MissedEventsRepository, type MissedEventWithRule } from './missed-events.repository';

/** Сколько кнопка работает (решение заказчика, шаг 218): потом список удаляется. */
export const MISSED_EVENTS_TTL_MS = 7 * 24 * 3_600_000;
/** До стольких — отдельными сообщениями, больше — списками (решение заказчика). */
export const MISSED_EVENTS_SINGLE_LIMIT = 50;
/** Строк в сообщении-списке. */
export const MISSED_EVENTS_LIST_LINES = 30;
/** Устаревшие списки удаляются раз в это время. */
const SWEEP_INTERVAL_MS = 3_600_000;
/** Ключей событий в одном запросе к журналу. */
const KEYS_PER_QUERY = 500;

/** Список одной сводки — то, что маршрутизатор отдаёт при её отправке. */
export interface MissedBatch {
  readonly batchId: string;
  readonly ruleId: string;
  readonly recipientId: string;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly events: readonly { readonly occurredAt: Date; readonly serialNo: bigint; readonly trigger: string }[];
}

/**
 * Кнопка «Показать пропущенные» под сводкой «за время без связи» в Telegram
 * (шаг 218). Маршрутизатор при отправке сводки сохраняет её список (`save`):
 * ключи событий терминала и триггер, без текстов. Нажатие (`resend`) собирает
 * сообщения из журнала `events` заново — тем же форматом, что и живые, — и
 * ставит в очередь с приоритетом `bulk`: темп чата держит очередь, новые
 * события идут впереди. Список одноразовый и живёт 7 дней.
 *
 * Тексты и имена не логируются.
 */
@Injectable()
export class MissedEventsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MissedEventsService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: MissedEventsRepository,
    private readonly personas: PersonasRepository,
    private readonly territories: TerritoriesRepository,
    private readonly photos: PassagePhotoStorage,
    private readonly outbox: NotificationOutbox,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  onApplicationBootstrap(): void {
    void this.sweep();
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Список сводки — в БД. Не записался — сводка уходит без кнопки (`false`). */
  async save(batch: MissedBatch, now: Date = new Date()): Promise<boolean> {
    try {
      await this.repository.insert(
        this.prisma,
        batch.events.map((event) => ({
          batchId: batch.batchId,
          ruleId: batch.ruleId,
          recipientId: batch.recipientId,
          deviceId: batch.deviceId,
          deviceName: batch.deviceName,
          occurredAt: event.occurredAt,
          serialNo: event.serialNo,
          trigger: event.trigger,
          createdAt: now,
        })),
      );
      return true;
    } catch (error) {
      // Нет БД, правило или получателя удалили только что.
      this.logger.warn(`Missed events list not saved: ${(error as Error)?.name ?? 'unknown'}`);
      return false;
    }
  }

  /**
   * Нажатие кнопки получателем `recipientId`: сообщения — в очередь, список —
   * удалить. Возвращает число событий; `null` — списка нет (уже нажата, чужая,
   * старше 7 дней, правило удалено).
   */
  async resend(batchId: string, recipientId: string, now: Date = new Date()): Promise<number | null> {
    const rows = await this.repository.findBatch(
      this.prisma,
      batchId,
      recipientId,
      new Date(now.getTime() - MISSED_EVENTS_TTL_MS),
    );
    if (rows.length === 0) return null;
    const events = await this.loadEvents(rows);
    // Сначала собрать, потом забрать: второе нажатие (другой участник группы) получит 0.
    if ((await this.repository.deleteBatch(this.prisma, batchId, recipientId)) === 0) return null;

    const first = rows[0]!;
    const source: OutgoingNotification['source'] = { kind: 'rule', id: first.ruleId, label: first.rule.name };
    for (const message of this.messages(events, first, source, now)) this.outbox.enqueue(message);
    return rows.length;
  }

  /** Удалить списки старше 7 дней. */
  async sweep(now: Date = new Date()): Promise<void> {
    try {
      await this.repository.deleteCreatedBefore(this.prisma, new Date(now.getTime() - MISSED_EVENTS_TTL_MS));
    } catch (error) {
      this.logger.warn(`Missed events sweep failed: ${(error as Error)?.name ?? 'unknown'}`);
    }
  }

  /** События списка с именами — по времени; строки, которой нет в журнале, нет и в сообщениях. */
  private async loadEvents(rows: readonly MissedEventWithRule[]): Promise<NotificationEvent[]> {
    const first = rows[0]!;
    const found = new Map<string, CommittedTerminalRow>();
    for (let start = 0; start < rows.length; start += KEYS_PER_QUERY) {
      const keys = rows.slice(start, start + KEYS_PER_QUERY);
      for (const row of await this.repository.findTerminalRows(this.prisma, first.deviceId, keys)) {
        if (row.serialNo === null || row.major === null || row.minor === null) continue;
        found.set(eventKey(row.occurredAt, row.serialNo), {
          occurredAt: row.occurredAt,
          serialNo: row.serialNo,
          major: row.major,
          minor: row.minor,
          personaId: row.personaId,
          departmentId: row.departmentId,
          fromTerritoryId: row.fromTerritoryId,
          toTerritoryId: row.toTerritoryId,
          cardNo: row.cardNo,
          deviceUserName: row.deviceUserName,
          receivedAt: row.receivedAt ?? row.occurredAt,
          photoKey: passagePhotoKeyOfRow({
            deviceId: first.deviceId,
            serialNo: row.serialNo,
            occurredAt: row.occurredAt,
            deviceReportedAt: row.deviceReportedAt,
          }),
        });
      }
    }

    const matched = rows.flatMap((row) => {
      const terminal = found.get(eventKey(row.occurredAt, row.serialNo));
      return terminal && isTerminalTrigger(row.trigger) ? [{ row: terminal, trigger: row.trigger }] : [];
    });
    const personaIds = matched.flatMap(({ row }) => (row.personaId ? [row.personaId] : []));
    const zoneIds = matched.flatMap(({ row }) =>
      [row.fromTerritoryId, row.toTerritoryId].filter((id): id is number => id !== null),
    );
    const personas = await this.personas.findNotificationNamesIncludingDeleted(this.prisma, personaIds);
    const zones = await this.territories.findNamesByIdsIncludingDeleted(this.prisma, zoneIds);
    const zoneName = (id: number | null) => (id === null ? null : (zones.get(id)?.name ?? `#${id}`));
    return matched.map(({ row, trigger }) => ({
      trigger,
      row,
      deviceName: first.deviceName,
      persona: row.personaId ? (personas.get(row.personaId) ?? null) : null,
      fromName: zoneName(row.fromTerritoryId),
      toName: zoneName(row.toTerritoryId),
    }));
  }

  /**
   * До 50 — по одному, как живые (с кадром, если правило его прикладывает);
   * больше — списками по 30 строк «время — кто — где», как сводка всплеска.
   */
  private messages(
    events: readonly NotificationEvent[],
    batch: MissedEventWithRule,
    source: OutgoingNotification['source'],
    now: Date,
  ): OutgoingNotification[] {
    const base = { recipientId: batch.recipientId, source, createdAt: now };
    if (events.length <= MISSED_EVENTS_SINGLE_LIMIT) {
      return events.map((event) => {
        const content = formatNotification(event, {
          now,
          timeZone: this.timeZone,
          lateAfterMs: this.settings.lateAfterMs,
        });
        const photoKey = event.row.photoKey;
        const withPhoto = batch.rule.attachPhoto && NOTIFICATION_TRIGGERS[event.trigger].photo;
        return {
          ...base,
          // Старое событие не срочное: тревога тоже — живые сообщения идут впереди.
          content: { ...content, priority: 'bulk' },
          ...(withPhoto && { photo: () => this.loadPhoto(photoKey), photoKey }),
        };
      });
    }
    const parts = Math.ceil(events.length / MISSED_EVENTS_LIST_LINES);
    return Array.from({ length: parts }, (_, index) => {
      const chunk = events.slice(index * MISSED_EVENTS_LIST_LINES, (index + 1) * MISSED_EVENTS_LIST_LINES);
      return {
        ...base,
        content: {
          icon: '',
          title: NOTIFICATION_MESSAGES.missed.listTitle(batch.deviceName, index + 1, parts),
          lines: chunk.map((event) => NOTIFICATION_MESSAGES.events.burstBullet(formatBurstLine(event, this.timeZone))),
          at: chunk.at(-1)!.row.occurredAt.toISOString(),
          late: false,
          priority: 'bulk',
          trigger: null,
        },
      };
    });
  }

  /** Кадр — уже на диске, если сохранился; нет файла — уходит текст. */
  private async loadPhoto(key: CommittedTerminalRow['photoKey']): Promise<Uint8Array | null> {
    const path = await this.photos.find(key);
    return path === null ? null : Bun.file(path).bytes();
  }
}

function eventKey(occurredAt: Date, serialNo: bigint): string {
  return `${occurredAt.getTime()}:${serialNo}`;
}

/** Триггер списка — строка из БД без CHECK по каталогу: чужое значение пропускается. */
const TERMINAL_TRIGGERS: ReadonlySet<string> = new Set<TerminalTrigger>([
  'arrival',
  'departure',
  'passage',
  'denied',
  'unknownPerson',
  'doorAlarm',
  'deviceTamper',
]);

function isTerminalTrigger(trigger: string): trigger is TerminalTrigger {
  return TERMINAL_TRIGGERS.has(trigger);
}
