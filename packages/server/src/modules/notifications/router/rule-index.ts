import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  NOTIFICATION_TRIGGER_KEYS,
  type DeliveryChannel,
  type IntervalLike,
  type NotificationEmailMode,
  type NotificationTrigger,
} from '@reflex/shared';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { PrismaService } from '../../../database/prisma.service';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { DevicesRepository } from '../../devices/devices.repository';
import { NotificationRulesRepository } from '../rules/notification-rules.repository';
import { NOTIFICATION_ROUTER_SETTINGS, type NotificationRouterSettings } from './router-settings';

/** Получатель правила — только `active`: остальным правило ничего не шлёт. */
export interface IndexedRecipient {
  readonly id: string;
  readonly name: string;
  readonly channel: DeliveryChannel;
}

/** Правило, готовое к сопоставлению: пустой фильтр — `null` («любые»). */
export interface IndexedRule {
  readonly id: string;
  readonly name: string;
  readonly attachPhoto: boolean;
  /** Порог «не на связи», минуты (шаг 168). */
  readonly offlineMinutes: number;
  /** Почта (шаг 170): письмо на каждое событие или сводкой раз в `emailDigestMinutes`. */
  readonly emailMode: NotificationEmailMode;
  readonly emailDigestMinutes: number;
  readonly triggers: ReadonlySet<NotificationTrigger>;
  readonly personaIds: ReadonlySet<string> | null;
  /** Подразделения правила вместе со всеми вложенными. */
  readonly departmentIds: ReadonlySet<string> | null;
  readonly deviceIds: ReadonlySet<string> | null;
  readonly territoryIds: ReadonlySet<number> | null;
  /** Номера домофона (шаг 180): только для триггеров вызова. */
  readonly numberIds: ReadonlySet<string> | null;
  /** «Когда активно»: интервалы расписания; `null` — всегда. */
  readonly schedule: readonly IntervalLike[] | null;
  readonly recipients: readonly IndexedRecipient[];
}

export interface IndexedDevice {
  readonly name: string;
  /** Фиксация по датчику (ADR-0024): с этого момента доступ ждёт итога; `null` — по предъявлению. */
  readonly doorSensorSince: Date | null;
  /** «Не на связи» (шаг 168): о выключенном оператором и не настроенном — не сообщать. */
  readonly enabled: boolean;
  readonly configured: boolean;
  /** Зоны двери: внутренняя и внешняя (`null` — снаружи); фильтр зон правила «не на связи». */
  readonly territoryIds: readonly number[];
}

/** Снимок индекса: правила по триггеру (по имени) и устройства. */
export class RuleSnapshot {
  private readonly byTrigger = new Map<NotificationTrigger, readonly IndexedRule[]>();

  constructor(
    readonly rules: readonly IndexedRule[],
    private readonly devices: ReadonlyMap<string, IndexedDevice>,
  ) {
    for (const trigger of NOTIFICATION_TRIGGER_KEYS) {
      this.byTrigger.set(
        trigger,
        rules.filter((rule) => rule.triggers.has(trigger)),
      );
    }
  }

  /** Правила с этим триггером — по имени: «первое по имени» решает при дублях. */
  rulesFor(trigger: NotificationTrigger): readonly IndexedRule[] {
    return this.byTrigger.get(trigger) ?? [];
  }

  device(id: string): IndexedDevice | undefined {
    return this.devices.get(id);
  }
}

/** Что меняет индекс: правила, получатели, подразделения (поддеревья), расписания, устройства (имя, фиксация). */
const RELOAD_PREFIXES = [
  'notificationRule.',
  'notificationRecipient.',
  'department.',
  'schedule.',
  'device.',
  // Удалённый номер уходит из фильтра правила каскадом (шаг 180).
  'intercom.numberDeleted',
] as const;

/**
 * Скомпилированные правила в памяти (шаг 164). Загружаются при первом
 * событии и перечитываются по `audit.committed` с типами из `RELOAD_PREFIXES`
 * — не чаще раза в `indexReloadMs` (по умолчанию секунда): массовая правка
 * подразделений не превращается в сотню перечитываний. Событие внутри этой
 * секунды идёт по прежнему снимку.
 */
@Injectable()
export class RuleIndex implements OnModuleDestroy {
  private current: RuleSnapshot | null = null;
  private loading: Promise<RuleSnapshot> | null = null;
  private stale = false;
  private loadedAt = Number.NEGATIVE_INFINITY;
  private readonly unsubscribe: Unsubscribe;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: NotificationRulesRepository,
    private readonly departments: DepartmentsRepository,
    private readonly devices: DevicesRepository,
    domainEvents: DomainEventsService,
    @Inject(NOTIFICATION_ROUTER_SETTINGS) private readonly settings: NotificationRouterSettings,
  ) {
    this.unsubscribe = domainEvents.on('audit.committed', ({ entries }) => {
      if (entries.some((entry) => RELOAD_PREFIXES.some((prefix) => entry.type.startsWith(prefix)))) this.stale = true;
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe();
  }

  /** Текущий снимок; первый раз и после изменений (не чаще раза в `indexReloadMs`) — перечитанный. */
  async snapshot(): Promise<RuleSnapshot> {
    const due = this.current === null || (this.stale && Date.now() - this.loadedAt >= this.settings.indexReloadMs);
    if (!due) return this.current!;
    if (!this.loading) {
      // Изменение во время загрузки снова поднимет `stale` — следующий снимок перечитает.
      this.stale = false;
      this.loadedAt = Date.now();
      this.loading = this.load().finally(() => {
        this.loading = null;
      });
    }
    try {
      this.current = await this.loading;
    } catch (error) {
      // Нет БД: прежний снимок лучше, чем ничего; без прежнего — ошибка вызывающему.
      this.stale = true;
      if (this.current === null) throw error;
    }
    return this.current;
  }

  private async load(): Promise<RuleSnapshot> {
    const rows = await this.rules.findEnabledForRouting(this.prisma);
    const devices = await this.devices.findNotificationProfiles(this.prisma);
    const rules: IndexedRule[] = [];
    for (const row of rows) {
      const departmentRoots = row.departments.map((link) => link.departmentId);
      const subtree = departmentRoots.length > 0 ? await this.departments.findSubtreeIdsMany(this.prisma, departmentRoots) : [];
      rules.push({
        id: row.id,
        name: row.name,
        attachPhoto: row.attachPhoto,
        offlineMinutes: row.offlineMinutes,
        emailMode: row.emailMode as NotificationEmailMode,
        emailDigestMinutes: row.emailDigestMinutes,
        triggers: new Set(row.triggers.map((link) => link.trigger as NotificationTrigger)),
        personaIds: setOrNull(row.personas.map((link) => link.personaId)),
        departmentIds: setOrNull(subtree),
        deviceIds: setOrNull(row.devices.map((link) => link.deviceId)),
        territoryIds: setOrNull(row.territories.map((link) => link.territoryId)),
        numberIds: setOrNull(row.numbers.map((link) => link.numberId)),
        schedule: row.activeSchedule ? row.activeSchedule.intervals : null,
        recipients: row.recipients
          .map((link) => link.recipient)
          .filter((recipient) => recipient.status === 'active')
          .map((recipient) => ({ id: recipient.id, name: recipient.name, channel: recipient.channel as DeliveryChannel })),
      });
    }
    return new RuleSnapshot(
      rules,
      new Map(
        devices.map((device) => [
          device.id,
          {
            name: device.name,
            doorSensorSince: device.passageConfirmation === 'doorSensor' ? device.passageConfirmationSince : null,
            enabled: device.enabled,
            configured: device.configured,
            territoryIds: [device.territoryId, device.outerTerritoryId].filter((id): id is number => id !== null),
          },
        ]),
      ),
    );
  }
}

function setOrNull<T>(values: readonly T[]): ReadonlySet<T> | null {
  return values.length === 0 ? null : new Set(values);
}
