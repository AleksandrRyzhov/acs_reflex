import { Injectable } from '@nestjs/common';
import { formatEventSummary, type EventSummaryParams, type JournalEventType } from '@reflex/shared';
import type {
  AccessGroup,
  Department,
  Device,
  Position,
  Schedule,
  User,
} from '../../../generated/prisma/client';
import { collectAuditEntry } from '../../common/events/audit-committed';
import type { TransactionClient } from '../../database/transaction.types';

/**
 * Тип предметной сущности для универсальной пары entityType/entityId
 * (нет выделенных колонок в events, как для user/device/... выше).
 * Единая константа — чтобы новые типы такого рода не плодили россыпь
 * строковых литералов по модулям.
 */
export const AUDIT_ENTITY_TYPES = {
  position: 'position',
  territory: 'territory',
  reportDocument: 'reportDocument',
  reportPreset: 'reportPreset',
  workSchedule: 'workSchedule',
  holiday: 'holiday',
  absence: 'absence',
  notificationRecipient: 'notificationRecipient',
  notificationRule: 'notificationRule',
  reportDelivery: 'reportDelivery',
  intercomNumber: 'intercomNumber',
  intercomMissedCall: 'intercomMissedCall',
} as const;

/** Кто совершил действие. `null` — системное событие (запуск, ротация, неудачный вход без учётной записи). */
export type AuditActor = Pick<User, 'id' | 'login' | 'displayName'> | null;

/** Откуда пришёл запрос — для событий без HTTP-контекста (сидирование, планировщик) не передаётся. */
export interface AuditRequestContext {
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
}

/**
 * Предметные сущности события — источник id и снапшота для колонок `events`.
 *
 * Сотрудник (`persona`) описан отдельным снапшотом, а не Prisma-моделью
 * (шаг 57): ФИО в модели Persona разложено на три поля, а событию нужна
 * готовая строка для personaNameSnapshot — её вычисляет вызывающий модуль
 * (personaFullName из shared), сюда передаётся уже собранной.
 */
export interface AuditTarget {
  readonly user?: Pick<User, 'id' | 'login'>;
  readonly persona?: { id: string; fio: string };
  readonly device?: Pick<Device, 'id' | 'name'>;
  readonly department?: Pick<Department, 'id' | 'name'>;
  readonly accessGroup?: Pick<AccessGroup, 'id' | 'name'>;
  readonly schedule?: Pick<Schedule, 'id' | 'name'>;
  /** Без выделенной колонки в events — пишется в универсальную пару entityType/entityId. */
  readonly position?: Pick<Position, 'id' | 'name'>;
  /** Тоже в entityType/entityId; номер зоны (Int, ADR-0025) пишется строкой. */
  readonly territory?: { id: number; name: string };
  /** Документ отчёта (шаг 143): `entityId` — номер без дефисов. */
  readonly reportDocument?: { number: string };
  /** Сохранённый отчёт (шаг 147): `entityId` — id набора. */
  readonly reportPreset?: { id: string };
  /** График работы (шаг 148): `entityId` — id графика. */
  readonly workSchedule?: { id: string };
  /** День производственного календаря (шаг 149): `entityId` — дата ГГГГ-ММ-ДД. */
  readonly holiday?: { date: string };
  /** Отсутствие (шаг 149): `entityId` — id записи; сотрудник — в `persona`. */
  readonly absence?: { id: string };
  /** Получатель рассылок (шаг 160) — тоже в entityType/entityId. */
  readonly notificationRecipient?: { id: string; name: string };
  /** Правило рассылки (шаг 163) — тоже в entityType/entityId. */
  readonly notificationRule?: { id: string; name: string };
  /** Рассылка отчёта по расписанию (шаг 166) — тоже в entityType/entityId. */
  readonly reportDelivery?: { id: string; name: string };
  /** Номер домофона (шаг 211) — тоже в entityType/entityId. */
  readonly intercomNumber?: { id: string; number: string; name: string };
  /** Пропущенный вызов (шаг 217): журнал по нему ведёт к снимку звонящего. */
  readonly intercomMissedCall?: { id: string };
}

export interface AuditWriteInput {
  /** Транзитный тип (шаг 95) сюда не пройдёт компиляцию: он не пишется в `events`. */
  readonly type: JournalEventType;
  readonly actor: AuditActor;
  readonly context?: AuditRequestContext;
  readonly target?: AuditTarget;
  /** Параметры подстановки в шаблон summary из каталога (шаг 34). */
  readonly params?: EventSummaryParams;
  /** Число затронутых сущностей — для одного события на массовую операцию (шаг 75). */
  readonly affectedCount?: number;
}

/**
 * Единственный способ записать в журнал `events` запись аудита (события
 * терминала пишет приём по курсору — ADR-0023).
 *
 * Пишет `Event` и `EventOutbox` одной операцией внутри переданной
 * транзакции — так «операция выполнена, событие не записалось» становится
 * невозможным состоянием (откат транзакции откатывает и событие).
 *
 * Первый аргумент — `TransactionClient`, без перегрузки «можно и без
 * транзакции»: у события без транзакции немедленно нашлись бы вызовы,
 * и инвариант «аудит = часть бизнес-операции» перестал бы действовать.
 * Событию, которому действительно негде взять транзакцию бизнес-операции
 * (запуск процесса, ротация), вызывающий код открывает её сам —
 * на одну эту запись.
 */
@Injectable()
export class AuditWriter {
  async write(tx: TransactionClient, input: AuditWriteInput): Promise<void> {
    const { type, actor, context, target, params, affectedCount } = input;

    const event = await tx.event.create({
      data: {
        type,
        summary: formatEventSummary(type, params),
        affectedCount: affectedCount ?? null,

        actorUserId: actor?.id ?? null,
        actorNameSnapshot: actor?.displayName ?? null,
        actorLoginSnapshot: actor?.login ?? null,

        ipAddress: context?.ipAddress ?? null,
        userAgent: context?.userAgent ?? null,

        userId: target?.user?.id ?? null,
        userLoginSnapshot: target?.user?.login ?? null,

        personaId: target?.persona?.id ?? null,
        personaNameSnapshot: target?.persona?.fio ?? null,

        deviceId: target?.device?.id ?? null,
        deviceNameSnapshot: target?.device?.name ?? null,

        departmentId: target?.department?.id ?? null,
        departmentNameSnapshot: target?.department?.name ?? null,

        accessGroupId: target?.accessGroup?.id ?? null,
        accessGroupNameSnapshot: target?.accessGroup?.name ?? null,

        scheduleId: target?.schedule?.id ?? null,
        scheduleNameSnapshot: target?.schedule?.name ?? null,

        ...auditEntity(target),
      },
    });

    // Тип денормализован в outbox (см. комментарий к модели EventOutbox):
    // диспетчер (шаг 39) фильтрует по правам на каждую доставку без join к events.
    await tx.eventOutbox.create({
      data: {
        eventId: event.id,
        occurredAt: event.occurredAt,
        type,
      },
    });

    // Step 109 (ADR-0020): withDomainEvents emits these as `audit.committed`
    // after the commit. Here, in the only writer of the journal, so no
    // service can change the database and forget to tell the devices.
    collectAuditEntry(tx, {
      type,
      personaId: target?.persona?.id ?? null,
      accessGroupId: target?.accessGroup?.id ?? null,
      deviceId: target?.device?.id ?? null,
      scheduleId: target?.schedule?.id ?? null,
      eventKey: { occurredAt: event.occurredAt, id: event.id },
    });
  }
}

/** Пара entityType/entityId для сущностей без выделенной колонки в events. */
function auditEntity(target: AuditTarget | undefined): { entityType: string | null; entityId: string | null } {
  if (target?.position) return { entityType: AUDIT_ENTITY_TYPES.position, entityId: target.position.id };
  if (target?.territory) {
    return { entityType: AUDIT_ENTITY_TYPES.territory, entityId: String(target.territory.id) };
  }
  if (target?.reportDocument) {
    return { entityType: AUDIT_ENTITY_TYPES.reportDocument, entityId: target.reportDocument.number };
  }
  if (target?.reportPreset) {
    return { entityType: AUDIT_ENTITY_TYPES.reportPreset, entityId: target.reportPreset.id };
  }
  if (target?.workSchedule) {
    return { entityType: AUDIT_ENTITY_TYPES.workSchedule, entityId: target.workSchedule.id };
  }
  if (target?.holiday) return { entityType: AUDIT_ENTITY_TYPES.holiday, entityId: target.holiday.date };
  if (target?.absence) return { entityType: AUDIT_ENTITY_TYPES.absence, entityId: target.absence.id };
  if (target?.notificationRecipient) {
    return { entityType: AUDIT_ENTITY_TYPES.notificationRecipient, entityId: target.notificationRecipient.id };
  }
  if (target?.notificationRule) {
    return { entityType: AUDIT_ENTITY_TYPES.notificationRule, entityId: target.notificationRule.id };
  }
  if (target?.reportDelivery) {
    return { entityType: AUDIT_ENTITY_TYPES.reportDelivery, entityId: target.reportDelivery.id };
  }
  if (target?.intercomNumber) {
    return { entityType: AUDIT_ENTITY_TYPES.intercomNumber, entityId: target.intercomNumber.id };
  }
  if (target?.intercomMissedCall) {
    return { entityType: AUDIT_ENTITY_TYPES.intercomMissedCall, entityId: target.intercomMissedCall.id };
  }
  return { entityType: null, entityId: null };
}
