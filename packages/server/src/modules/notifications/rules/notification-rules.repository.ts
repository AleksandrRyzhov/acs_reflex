import { Injectable } from '@nestjs/common';
import type { SaveNotificationRuleDto } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/**
 * Правило с именами области, получателей и расписания — по запросу на вид
 * сущности (Prisma собирает `IN (…)`). Сотрудники — включая мягко удалённых,
 * зоны — включая скрытых: они остаются в правиле с пометкой. Это не список
 * сотрудников, поэтому мимо `PersonasRepository` (как у наборов отчётов).
 */
const RULE_INCLUDE = {
  triggers: { select: { trigger: true } },
  departments: { select: { department: { select: { id: true, name: true } } } },
  personas: {
    select: { persona: { select: { id: true, lastName: true, firstName: true, middleName: true, deletedAt: true } } },
  },
  devices: { select: { device: { select: { id: true, name: true } } } },
  territories: { select: { territory: { select: { id: true, name: true, deletedAt: true } } } },
  numbers: { select: { number: { select: { id: true, number: true, name: true } } } },
  recipients: { select: { recipient: { select: { id: true, name: true, channel: true, status: true } } } },
  activeSchedule: { select: { id: true, name: true } },
} satisfies Prisma.NotificationRuleInclude;

export type NotificationRuleRow = Prisma.NotificationRuleGetPayload<{ include: typeof RULE_INCLUDE }>;

/**
 * `notification_rules` и таблицы связей (шаг 163). Методы принимают
 * `PrismaLike` первым параметром — транзакцию открывает сервис.
 */
@Injectable()
export class NotificationRulesRepository {
  findAll(db: PrismaLike): Promise<NotificationRuleRow[]> {
    return db.notificationRule.findMany({ include: RULE_INCLUDE, orderBy: { name: 'asc' } });
  }

  findById(db: PrismaLike, id: string): Promise<NotificationRuleRow | null> {
    return db.notificationRule.findUnique({ where: { id }, include: RULE_INCLUDE });
  }

  async create(db: PrismaLike, dto: SaveNotificationRuleDto, createdByUserId: string): Promise<string> {
    const { id } = await db.notificationRule.create({
      data: { ...columns(dto), createdByUserId },
      select: { id: true },
    });
    await this.insertLinks(db, id, dto);
    return id;
  }

  /** Замена целиком: колонки — `UPDATE`, связи — удалить и вставить заново. */
  async replace(db: PrismaLike, id: string, dto: SaveNotificationRuleDto): Promise<void> {
    await db.notificationRule.update({ where: { id }, data: columns(dto) });
    await db.notificationRuleTrigger.deleteMany({ where: { ruleId: id } });
    await db.notificationRuleDepartment.deleteMany({ where: { ruleId: id } });
    await db.notificationRulePersona.deleteMany({ where: { ruleId: id } });
    await db.notificationRuleDevice.deleteMany({ where: { ruleId: id } });
    await db.notificationRuleTerritory.deleteMany({ where: { ruleId: id } });
    await db.notificationRuleIntercomNumber.deleteMany({ where: { ruleId: id } });
    await db.notificationRuleRecipient.deleteMany({ where: { ruleId: id } });
    await this.insertLinks(db, id, dto);
  }

  async setEnabled(db: PrismaLike, id: string, enabled: boolean): Promise<void> {
    await db.notificationRule.update({ where: { id }, data: { enabled } });
  }

  /**
   * Включённые правила со связями — для индекса маршрутизатора (шаг 164):
   * только id, без имён области; получатели — с каналом и статусом,
   * расписание — интервалами.
   */
  findEnabledForRouting(db: PrismaLike) {
    return db.notificationRule.findMany({
      where: { enabled: true },
      select: {
        id: true,
        name: true,
        attachPhoto: true,
        offlineMinutes: true,
        emailMode: true,
        emailDigestMinutes: true,
        triggers: { select: { trigger: true } },
        departments: { select: { departmentId: true } },
        personas: { select: { personaId: true } },
        devices: { select: { deviceId: true } },
        territories: { select: { territoryId: true } },
        numbers: { select: { numberId: true } },
        recipients: { select: { recipient: { select: { id: true, name: true, channel: true, status: true } } } },
        activeSchedule: { select: { intervals: { select: { weekday: true, startMinute: true, endMinute: true } } } },
      },
      orderBy: { name: 'asc' },
    });
  }

  /** Связи уходят каскадом. */
  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.notificationRule.delete({ where: { id } });
  }

  private async insertLinks(db: PrismaLike, ruleId: string, dto: SaveNotificationRuleDto): Promise<void> {
    await db.notificationRuleTrigger.createMany({ data: dto.triggers.map((trigger) => ({ ruleId, trigger })) });
    await db.notificationRuleRecipient.createMany({
      data: dto.recipientIds.map((recipientId) => ({ ruleId, recipientId })),
    });
    if (dto.departmentIds.length > 0) {
      await db.notificationRuleDepartment.createMany({
        data: dto.departmentIds.map((departmentId) => ({ ruleId, departmentId })),
      });
    }
    if (dto.personaIds.length > 0) {
      await db.notificationRulePersona.createMany({ data: dto.personaIds.map((personaId) => ({ ruleId, personaId })) });
    }
    if (dto.deviceIds.length > 0) {
      await db.notificationRuleDevice.createMany({ data: dto.deviceIds.map((deviceId) => ({ ruleId, deviceId })) });
    }
    if (dto.territoryIds.length > 0) {
      await db.notificationRuleTerritory.createMany({
        data: dto.territoryIds.map((territoryId) => ({ ruleId, territoryId })),
      });
    }
    if (dto.numberIds.length > 0) {
      await db.notificationRuleIntercomNumber.createMany({
        data: dto.numberIds.map((numberId) => ({ ruleId, numberId })),
      });
    }
  }
}

function columns(dto: SaveNotificationRuleDto) {
  return {
    name: dto.name,
    enabled: dto.enabled,
    activeScheduleId: dto.activeScheduleId,
    attachPhoto: dto.attachPhoto,
    offlineMinutes: dto.offlineMinutes,
    emailMode: dto.emailMode,
    emailDigestMinutes: dto.emailDigestMinutes,
  };
}
