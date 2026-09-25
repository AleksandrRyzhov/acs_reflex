import { Injectable } from '@nestjs/common';
import type { PersonaFieldChange, PersonaHistoryType } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import { toDbDate } from '../../../common/time/date-only';
import type { TransactionClient } from '../../../database/transaction.types';
import type { AuditActor } from '../../audit/audit.writer';
import { HISTORY_COLUMNS, isHistoryDateField } from './persona-history.columns';

export interface PersonaHistoryInput {
  readonly personaId: string;
  readonly type: PersonaHistoryType;
  readonly actor: AuditActor;
  /** Номер карты или автономер. Для пин-кода не передаётся никогда. */
  readonly identifierValue?: string;
  readonly changes?: readonly PersonaFieldChange[];
}

/**
 * Строк в одном INSERT. Postgres принимает не больше 65 535 параметров
 * на запрос, у записи истории их до тридцати: 500 × 30 = 15 000 —
 * с запасом, а тысяча строк одним createMany могла бы в предел не уложиться.
 */
const BATCH_SIZE = 500;

/**
 * Единственный способ записать историю сотрудника.
 *
 * Первый параметр — обязательный `TransactionClient`, как у AuditWriter:
 * история — часть бизнес-операции, операция откатилась — откатилась и запись.
 *
 * Ничего не проверяет: корректность изменений обеспечивает тот, кто их собрал
 * (шаг 72), а отсутствие пин-кода держит CHECK persona_changes_pin_without_value.
 */
@Injectable()
export class PersonaHistoryWriter {
  /** Одна запись — в транзакции бизнес-операции, рядом с audit.write. */
  async write(tx: TransactionClient, input: PersonaHistoryInput): Promise<void> {
    await tx.personaChange.create({ data: toRow(input) });
  }

  /**
   * Много записей (массовые операции, шаг 76) — пачками по BATCH_SIZE.
   * Пачки идут последовательно и в порядке массива: от него зависят id,
   * а значит и порядок в ленте.
   */
  async writeMany(tx: TransactionClient, inputs: readonly PersonaHistoryInput[]): Promise<void> {
    for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
      await tx.personaChange.createMany({ data: inputs.slice(start, start + BATCH_SIZE).map(toRow) });
    }
  }
}

function toRow(input: PersonaHistoryInput): Prisma.PersonaChangeCreateManyInput {
  const row: Prisma.PersonaChangeCreateManyInput = {
    personaId: input.personaId,
    type: input.type,
    actorUserId: input.actor?.id ?? null,
    actorNameSnapshot: input.actor?.displayName ?? null,
    actorLoginSnapshot: input.actor?.login ?? null,
    identifierValue: input.identifierValue ?? null,
  };

  // Поле, которого нет в changes, остаётся NULL с обеих сторон.
  const columns = row as Record<string, unknown>;
  for (const { field, before, after } of input.changes ?? []) {
    const [beforeColumn, afterColumn] = HISTORY_COLUMNS[field];
    columns[beforeColumn] = isHistoryDateField(field) ? toDbDate(before) : before;
    columns[afterColumn] = isHistoryDateField(field) ? toDbDate(after) : after;
  }
  return row;
}
