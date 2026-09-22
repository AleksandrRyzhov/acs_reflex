import { Injectable } from '@nestjs/common';
import { formatEventSummary, type EventSummaryParams, type EventType } from '@reflex/shared';
import type {
  AccessGroup,
  Department,
  Device,
  Position,
  Schedule,
  User,
} from '../../../generated/prisma/client';
import type { TransactionClient } from '../../database/transaction.types';

/**
 * Тип предметной сущности для универсальной пары entityType/entityId
 * (нет выделенных колонок в events, как для user/device/... выше).
 * Единая константа — чтобы новые типы такого рода не плодили россыпь
 * строковых литералов по модулям.
 */
export const AUDIT_ENTITY_TYPES = {
  position: 'position',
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
 * Сотрудник (`persona`) описан отдельным снапшотом, а не Prisma-моделью:
 * таблица `personas` появляется только в фазе G (шаг 57), а события
 * `persona.*` уже есть в каталоге (шаг 34) и понадобятся раньше — модулям
 * аудита аутентификации и пользователей на переданного actor'а достаточно.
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
}

export interface AuditWriteInput {
  readonly type: EventType;
  readonly actor: AuditActor;
  readonly context?: AuditRequestContext;
  readonly target?: AuditTarget;
  /** Параметры подстановки в шаблон summary из каталога (шаг 34). */
  readonly params?: EventSummaryParams;
  /** Число затронутых сущностей — для одного события на массовую операцию (шаг 75). */
  readonly affectedCount?: number;
}

/**
 * Единственный способ записать событие в журнал аудита.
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

        entityType: target?.position ? AUDIT_ENTITY_TYPES.position : null,
        entityId: target?.position?.id ?? null,
      },
    });

    // Тип денормализован в outbox (см. комментарий к модели EventOutbox):
    // диспетчер (шаг 39) фильтрует по правам на каждую доставку без join к events.
    await tx.eventOutbox.create({
      data: {
        eventId: event.id,
        occurredAt: event.occurredAt,
        type: event.type,
      },
    });
  }
}
