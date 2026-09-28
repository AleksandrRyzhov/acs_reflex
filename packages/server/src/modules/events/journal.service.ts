import { Injectable } from '@nestjs/common';
import {
  EVENT_CATALOG,
  JOURNAL_DEFAULT_RANGE_HOURS,
  JOURNAL_PAGE_SIZE,
  isEventType,
  journalEventTypes,
  type EventType,
  type JournalPage,
  type JournalQueryDto,
  type Permission,
} from '@reflex/shared';
import type { Event } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { JournalRepository } from './journal.repository';

/**
 * Журнал событий для оператора (шаг 43): фильтрация по правам,
 * дефолтный период и сборка keyset-курсора для следующей страницы.
 *
 * Только чтение — `events` неизменяема (запрет №4 в CLAUDE.md), у сервиса
 * нет ни одного пишущего метода.
 */
@Injectable()
export class JournalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: JournalRepository,
  ) {}

  async getPage(query: JournalQueryDto, operatorPermissions: ReadonlySet<Permission>): Promise<JournalPage> {
    const from = query.from ? new Date(query.from) : defaultFrom();
    const to = query.to ? new Date(query.to) : undefined;

    // Видимость по правам — обязательно на сервере (задание шага): тип,
    // на который у оператора нет requiredPermission, не должен попасть
    // в выдачу, даже если он явно перечислен в query.types.
    // journalEventTypes — без транзитных (шаг 95): в events их нет.
    const permitted = journalEventTypes(operatorPermissions);
    const requested = query.types?.filter(isEventType);
    const visibleTypes = requested ? permitted.filter((type) => requested.includes(type)) : permitted;

    const rows = await this.repository.findPage(this.prisma, {
      from,
      to,
      visibleTypes,
      actorUserId: query.actorUserId,
      personaId: query.personaId,
      userId: query.userId,
      search: query.search,
      cursor: query.cursor,
    });

    const hasMore = rows.length > JOURNAL_PAGE_SIZE;
    const page = hasMore ? rows.slice(0, JOURNAL_PAGE_SIZE) : rows;
    const last = page.at(-1);

    return {
      items: page.map(toEntry),
      nextCursor: hasMore && last ? { occurredAt: last.occurredAt.toISOString(), id: last.id } : null,
    };
  }
}

/** Нижняя граница периода по умолчанию — сейчас минус JOURNAL_DEFAULT_RANGE_HOURS. */
function defaultFrom(): Date {
  return new Date(Date.now() - JOURNAL_DEFAULT_RANGE_HOURS * 60 * 60_000);
}

function toEntry(event: Event): JournalPage['items'][number] {
  const type = event.type as EventType;
  return {
    id: event.id,
    occurredAt: event.occurredAt.toISOString(),
    type: event.type,
    title: EVENT_CATALOG[type]?.title ?? event.type,
    summary: event.summary,
    actorUserId: event.actorUserId,
    actorNameSnapshot: event.actorNameSnapshot,
    actorLoginSnapshot: event.actorLoginSnapshot,
    personaId: event.personaId,
    personaNameSnapshot: event.personaNameSnapshot,
    userId: event.userId,
    userLoginSnapshot: event.userLoginSnapshot,
    deviceId: event.deviceId,
    deviceNameSnapshot: event.deviceNameSnapshot,
    departmentId: event.departmentId,
    departmentNameSnapshot: event.departmentNameSnapshot,
    accessGroupId: event.accessGroupId,
    accessGroupNameSnapshot: event.accessGroupNameSnapshot,
    scheduleId: event.scheduleId,
    scheduleNameSnapshot: event.scheduleNameSnapshot,
    affectedCount: event.affectedCount,
  };
}
