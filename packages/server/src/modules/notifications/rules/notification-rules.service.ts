import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  formatNotificationPreview,
  NOTIFICATION_MESSAGES,
  NOTIFICATION_TRIGGER_KEYS,
  NOTIFICATION_TRIGGERS,
  personaFullName,
  UI_MESSAGES,
  type NotificationChannel,
  type NotificationEmailDigestMinutes,
  type NotificationEmailMode,
  type NotificationRecipientStatus,
  type NotificationRuleItem,
  type NotificationTrigger,
  type SaveNotificationRuleDto,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PermissionsService } from '../../permissions/permissions.service';
import { NotificationOutbox } from '../delivery/notification-outbox';
import { NOTIFICATION_TIME_ZONE } from '../router/router-settings';
import { NotificationRulesRepository, type NotificationRuleRow } from './notification-rules.repository';

/**
 * Правила событий (шаг 163, ADR-0032, п. 4–5). Что получает получатель, решают
 * правила, а не его права, поэтому редактор правила распоряжается только
 * событиями, которые сам вправе видеть: при создании, изменении, включении и
 * удалении — в том числе чужого правила. Срабатывание — шаг 164: он перечитает
 * правила по `audit.committed` с типами `notificationRule.*`.
 */
@Injectable()
export class NotificationRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: NotificationRulesRepository,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly delivery: NotificationOutbox,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  async list(): Promise<NotificationRuleItem[]> {
    return (await this.repository.findAll(this.prisma)).map(toNotificationRuleItem);
  }

  async get(id: string): Promise<NotificationRuleItem> {
    return toNotificationRuleItem(await this.find(id));
  }

  async create(dto: SaveNotificationRuleDto, actor: User): Promise<NotificationRuleItem> {
    await this.assertTriggersAllowed(dto.triggers, actor);
    const id = await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const created = await this.repository.create(tx, dto, actor.id);
        await this.audit.write(tx, {
          type: 'notificationRule.created',
          actor,
          target: { notificationRule: { id: created, name: dto.name } },
          params: { name: dto.name },
        });
        return { result: created };
      }),
    );
    return this.get(id);
  }

  /** Связи заменяются целиком; права нужны и на прежние триггеры правила, и на новые. */
  async update(id: string, dto: SaveNotificationRuleDto, actor: User): Promise<NotificationRuleItem> {
    const existing = await this.find(id);
    await this.assertTriggersAllowed([...triggersOf(existing), ...dto.triggers], actor);

    // Без изменений — без записи на SD и без строки журнала.
    if (sameRule(existing, dto)) return toNotificationRuleItem(existing);

    await this.guardViolations(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        await this.repository.replace(tx, id, dto);
        await this.audit.write(tx, {
          type: 'notificationRule.updated',
          actor,
          target: { notificationRule: { id, name: dto.name } },
          params: { name: dto.name },
        });
        return { result: undefined };
      }),
    );
    return this.get(id);
  }

  async setEnabled(id: string, enabled: boolean, actor: User): Promise<NotificationRuleItem> {
    const existing = await this.find(id);
    await this.assertTriggersAllowed(triggersOf(existing), actor);
    if (existing.enabled === enabled) return toNotificationRuleItem(existing);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.setEnabled(tx, id, enabled);
      await this.audit.write(tx, {
        type: 'notificationRule.toggled',
        actor,
        target: { notificationRule: { id, name: existing.name } },
        params: { name: existing.name, state: UI_MESSAGES.notifications.ruleEnabledState(enabled) },
      });
      return { result: undefined };
    });
    return this.get(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.find(id);
    await this.assertTriggersAllowed(triggersOf(existing), actor);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // entityId — без внешнего ключа, порядок записи не важен; пишется до удаления, как у получателей.
      await this.audit.write(tx, {
        type: 'notificationRule.deleted',
        actor,
        target: { notificationRule: { id, name: existing.name } },
        params: { name: existing.name },
      });
      await this.repository.deleteById(tx, id);
      return { result: undefined };
    });
  }

  /**
   * `POST /notification-rules/:id/test` (шаг 165): пример сообщения первого
   * триггера правила — всем его получателям, с пометкой «Тест». Данные примера
   * вымышленные («Иванов Иван Иванович», первая дверь правила или «Главный
   * вход»), поэтому права на триггеры не нужны. Неактивного получателя очередь
   * выбросит с записью в журнале отправки.
   */
  async sendTest(id: string): Promise<void> {
    const rule = toNotificationRuleItem(await this.find(id));
    const trigger = rule.triggers[0];
    if (trigger === undefined) return;
    const now = new Date();
    const sample = formatNotificationPreview(trigger, {
      deviceName: rule.devices[0]?.name ?? null,
      at: now,
      timeZone: this.timeZone,
      offlineMinutes: rule.offlineMinutes,
    });
    const content = {
      icon: sample.icon,
      title: NOTIFICATION_MESSAGES.ruleTest.title(sample.title),
      lines: [...sample.lines, NOTIFICATION_MESSAGES.ruleTest.line(rule.name)],
      at: now.toISOString(),
      late: false,
      // Тест не обгоняет настоящие тревоги в очереди получателя.
      priority: 'normal' as const,
      trigger,
    };
    for (const recipient of rule.recipients) {
      this.delivery.enqueue({
        recipientId: recipient.id,
        content,
        source: { kind: 'test', id: rule.id, label: NOTIFICATION_MESSAGES.ruleTest.source(rule.name) },
        createdAt: now,
      });
    }
  }

  /**
   * Подмножество прав (ADR-0032, п. 4): у редактора — `requiredPermission`
   * каждого триггера. Эффективные права — как при выдаче прав операторам
   * (`PermissionsService.getEffectivePermissions`, с `implies`).
   */
  private async assertTriggersAllowed(triggers: readonly NotificationTrigger[], actor: User): Promise<void> {
    const available = await this.permissions.getEffectivePermissions(actor);
    const chosen = new Set(triggers);
    // По порядку каталога: при нескольких недоступных ответ всегда одинаковый.
    const forbidden = NOTIFICATION_TRIGGER_KEYS.find(
      (trigger) => chosen.has(trigger) && !available.has(NOTIFICATION_TRIGGERS[trigger].requiredPermission),
    );
    if (forbidden) {
      throw new AppException('notificationRule.triggerForbidden', {
        trigger: forbidden,
        title: NOTIFICATION_MESSAGES.triggers[forbidden].title,
      });
    }
  }

  private async find(id: string): Promise<NotificationRuleRow> {
    const rule = await this.repository.findById(this.prisma, id);
    if (!rule) throw new AppException('notificationRule.notFound');
    return rule;
  }

  /**
   * Вокруг всей транзакции (PATTERNS, «Нарушение ограничений БД»): имя занято —
   * `nameTaken` с полем; сущность области, получатель или расписание удалены,
   * пока открыта форма, — ошибка проверки.
   */
  private async guardViolations<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'notificationRule.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('notificationRule.nameTaken', { name }) }, cause: error },
        );
      }
      if (isForeignKeyViolation(error)) throw new AppException('common.validation', undefined, { cause: error });
      throw error;
    }
  }
}

/** Ключи вне каталога (строка старой версии) отбрасываются: их не выбрать и не показать. */
function triggersOf(row: NotificationRuleRow): NotificationTrigger[] {
  return row.triggers
    .map(({ trigger }) => trigger)
    .filter((trigger): trigger is NotificationTrigger => Object.hasOwn(NOTIFICATION_TRIGGERS, trigger));
}

/** Области сортируются по имени: порядка у пары «правило — сущность» нет. */
function byName<T extends { name: string }>(items: T[]): T[] {
  return items.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function toNotificationRuleItem(row: NotificationRuleRow): NotificationRuleItem {
  const chosen = new Set(triggersOf(row));
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    // По порядку каталога, а не вставки.
    triggers: NOTIFICATION_TRIGGER_KEYS.filter((trigger) => chosen.has(trigger)),
    personas: byName(
      row.personas.map(({ persona }) => ({
        id: persona.id,
        name: personaFullName(persona),
        deleted: persona.deletedAt !== null,
      })),
    ),
    departments: byName(row.departments.map(({ department }) => ({ id: department.id, name: department.name }))),
    devices: byName(row.devices.map(({ device }) => ({ id: device.id, name: device.name }))),
    territories: byName(
      row.territories.map(({ territory }) => ({
        id: territory.id,
        name: territory.name,
        hidden: territory.deletedAt !== null,
      })),
    ),
    numbers: byName(row.numbers.map(({ number }) => ({ id: number.id, number: number.number, name: number.name }))),
    activeSchedule: row.activeSchedule ? { id: row.activeSchedule.id, name: row.activeSchedule.name } : null,
    attachPhoto: row.attachPhoto,
    offlineMinutes: row.offlineMinutes,
    emailMode: row.emailMode as NotificationEmailMode,
    emailDigestMinutes: row.emailDigestMinutes as NotificationEmailDigestMinutes,
    recipients: byName(
      row.recipients.map(({ recipient }) => ({
        id: recipient.id,
        name: recipient.name,
        channel: recipient.channel as NotificationChannel,
        status: recipient.status as NotificationRecipientStatus,
      })),
    ),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Совпадает ли сохранённое правило с новым — порядок в списках не важен. */
function sameRule(row: NotificationRuleRow, dto: SaveNotificationRuleDto): boolean {
  const sorted = <T extends string | number>(ids: readonly T[]) => [...ids].map(String).sort().join(',');
  return (
    row.name === dto.name &&
    row.enabled === dto.enabled &&
    row.activeScheduleId === dto.activeScheduleId &&
    row.attachPhoto === dto.attachPhoto &&
    row.offlineMinutes === dto.offlineMinutes &&
    row.emailMode === dto.emailMode &&
    row.emailDigestMinutes === dto.emailDigestMinutes &&
    sorted(row.triggers.map((item) => item.trigger)) === sorted(dto.triggers) &&
    sorted(row.personas.map((item) => item.persona.id)) === sorted(dto.personaIds) &&
    sorted(row.departments.map((item) => item.department.id)) === sorted(dto.departmentIds) &&
    sorted(row.devices.map((item) => item.device.id)) === sorted(dto.deviceIds) &&
    sorted(row.territories.map((item) => item.territory.id)) === sorted(dto.territoryIds) &&
    sorted(row.numbers.map((item) => item.number.id)) === sorted(dto.numberIds) &&
    sorted(row.recipients.map((item) => item.recipient.id)) === sorted(dto.recipientIds)
  );
}
