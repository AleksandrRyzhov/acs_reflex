import { Injectable } from '@nestjs/common';
import type { SaveAbsenceDto } from '@reflex/shared';
import type { Absence, Prisma } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';

/**
 * Сотрудник отсутствия — ФИО и подразделение для списка. Мягко удалённые
 * **не** отфильтрованы: отсутствие — история табеля и остаётся после удаления
 * сотрудника (поэтому чтение через связь, а не через `PersonasRepository`).
 */
const withPersona = {
  persona: {
    select: {
      lastName: true,
      firstName: true,
      middleName: true,
      deletedAt: true,
      department: { select: { id: true, name: true } },
    },
  },
} as const satisfies Prisma.AbsenceInclude;

export type AbsenceWithPersona = Prisma.AbsenceGetPayload<{ include: typeof withPersona }>;

export interface AbsenceFilter {
  readonly from: string;
  readonly to: string;
  readonly personaIds?: readonly string[];
  /** Уже раскрыты вместе с вложенными, если нужно. */
  readonly departmentIds?: readonly string[];
}

/**
 * Доступ к таблице absences (шаг 149). Методы принимают `PrismaLike`
 * первым параметром: границу транзакции задаёт сервис.
 */
@Injectable()
export class AbsencesRepository {
  /** Отсутствия, задевающие период (`date_from <= to AND date_to >= from`). */
  async findMany(db: PrismaLike, filter: AbsenceFilter): Promise<AbsenceWithPersona[]> {
    return db.absence.findMany({
      where: {
        ...overlapping(filter.from, filter.to),
        ...(filter.personaIds ? { personaId: { in: [...filter.personaIds] } } : {}),
        ...(filter.departmentIds ? { persona: { departmentId: { in: [...filter.departmentIds] } } } : {}),
      },
      include: withPersona,
      orderBy: [{ dateFrom: 'asc' }, { persona: { searchName: 'asc' } }, { id: 'asc' }],
    });
  }

  /**
   * Отсутствия сотрудников, задевающие период, — одним запросом на всех
   * (табель, шаг 154): вид и даты, без ФИО.
   */
  async findForPersonas(db: PrismaLike, personaIds: readonly string[], from: string, to: string): Promise<Absence[]> {
    if (personaIds.length === 0) return [];
    return db.absence.findMany({
      where: { personaId: { in: [...personaIds] }, ...overlapping(from, to) },
      orderBy: [{ personaId: 'asc' }, { dateFrom: 'asc' }],
    });
  }

  async findById(db: PrismaLike, id: string): Promise<AbsenceWithPersona | null> {
    return db.absence.findUnique({ where: { id }, include: withPersona });
  }

  /**
   * Первое отсутствие сотрудника, пересекающееся с `from..to` (кроме
   * `exceptId`). Надёжно только под блокировкой строки сотрудника: иначе
   * параллельная вставка проскочит между проверкой и записью.
   */
  async findOverlapping(
    db: PrismaLike,
    personaId: string,
    from: string,
    to: string,
    exceptId?: string,
  ): Promise<Absence | null> {
    return db.absence.findFirst({
      where: { personaId, ...overlapping(from, to), ...(exceptId ? { id: { not: exceptId } } : {}) },
      orderBy: { dateFrom: 'asc' },
    });
  }

  async create(db: PrismaLike, dto: SaveAbsenceDto): Promise<Absence> {
    return db.absence.create({ data: { personaId: dto.personaId, ...columns(dto) } });
  }

  async update(db: PrismaLike, id: string, dto: SaveAbsenceDto): Promise<Absence> {
    return db.absence.update({ where: { id }, data: columns(dto) });
  }

  /** `false` — записи уже нет (её удалил параллельный запрос). */
  async deleteById(db: PrismaLike, id: string): Promise<boolean> {
    const deleted = await db.absence.deleteMany({ where: { id } });
    return deleted.count > 0;
  }
}

function overlapping(from: string, to: string) {
  return { dateFrom: { lte: toDbDate(to) }, dateTo: { gte: toDbDate(from) } };
}

function columns(dto: SaveAbsenceDto) {
  return { kind: dto.kind, dateFrom: toDbDate(dto.dateFrom), dateTo: toDbDate(dto.dateTo), note: dto.note };
}
