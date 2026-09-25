import { Injectable } from '@nestjs/common';
import {
  AppException,
  EVENT_CATALOG,
  PERSONA_HISTORY_FIELDS,
  PERSONA_HISTORY_PAGE_SIZE,
  type PersonaFieldChange,
  type PersonaHistoryEntry,
  type PersonaHistoryPage,
  type PersonaHistoryType,
} from '@reflex/shared';
import type { PersonaChange } from '../../../../generated/prisma/client';
import { fromDbDate } from '../../../common/time/date-only';
import { PrismaService } from '../../../database/prisma.service';
import { PersonasRepository } from '../personas.repository';
import { HISTORY_COLUMNS, isHistoryDateField } from './persona-history.columns';
import { PersonaHistoryRepository } from './persona-history.repository';

/** Чтение ленты истории сотрудника (шаг 71). */
@Injectable()
export class PersonaHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly personas: PersonasRepository,
    private readonly history: PersonaHistoryRepository,
  ) {}

  /**
   * Историю удалённого сотрудника смотрят в корзине (шаг 78), поэтому 404 —
   * только если строки сотрудника нет совсем.
   */
  async page(personaId: string, cursor?: string): Promise<PersonaHistoryPage> {
    if (!(await this.personas.existsIncludingDeleted(this.prisma, personaId))) {
      throw new AppException('common.notFound');
    }

    // Формат курсора уже проверила personaHistoryQuerySchema.
    const rows = await this.history.findPage(
      this.prisma,
      personaId,
      cursor !== undefined ? BigInt(cursor) : undefined,
      PERSONA_HISTORY_PAGE_SIZE,
    );
    const items = rows.slice(0, PERSONA_HISTORY_PAGE_SIZE).map(toEntry);
    const hasMore = rows.length > PERSONA_HISTORY_PAGE_SIZE;
    return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
  }
}

function toEntry(row: PersonaChange): PersonaHistoryEntry {
  // Колонка type — строка без CHECK; пишет её только PersonaHistoryWriter
  // с типом PersonaHistoryType, поэтому приведение безопасно.
  const type = row.type as PersonaHistoryType;
  return {
    // BigInt в JSON не сериализуется — наружу только строкой.
    id: row.id.toString(),
    occurredAt: row.occurredAt.toISOString(),
    type,
    title: EVENT_CATALOG[type]?.title ?? type,
    actorUserId: row.actorUserId,
    actorNameSnapshot: row.actorNameSnapshot,
    actorLoginSnapshot: row.actorLoginSnapshot,
    identifierValue: row.identifierValue,
    changes: toChanges(row),
  };
}

/**
 * Поле попадает в список, если хотя бы одна колонка пары не NULL, а не
 * «если before !== after»: изменение между двумя записями с одинаковой
 * подписью (шаг 72 сравнивает ссылки по id) тоже должно быть видно.
 */
function toChanges(row: PersonaChange): PersonaFieldChange[] {
  const changes: PersonaFieldChange[] = [];
  for (const field of PERSONA_HISTORY_FIELDS) {
    const [beforeColumn, afterColumn] = HISTORY_COLUMNS[field];
    const rawBefore = row[beforeColumn];
    const rawAfter = row[afterColumn];
    if (rawBefore === null && rawAfter === null) continue;

    changes.push(
      isHistoryDateField(field)
        ? { field, before: fromDbDate(rawBefore as Date | null), after: fromDbDate(rawAfter as Date | null) }
        : { field, before: rawBefore as string | null, after: rawAfter as string | null },
    );
  }
  return changes;
}
