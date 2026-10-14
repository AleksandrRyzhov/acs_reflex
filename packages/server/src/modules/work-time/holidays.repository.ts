import { Injectable } from '@nestjs/common';
import type { SaveHolidayDto } from '@reflex/shared';
import type { Holiday } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';
import type { PrismaLike } from '../../database/transaction.types';

/** Новая строка календаря — для `POST /holidays/fixed`. */
export interface HolidayRow {
  readonly date: string;
  readonly kind: string;
  readonly replacesWeekday: number | null;
  readonly name: string;
}

/**
 * Доступ к таблице holidays (шаг 149). Методы принимают `PrismaLike`
 * первым параметром: границу транзакции задаёт сервис.
 */
@Injectable()
export class HolidaysRepository {
  /** Даты года `from..to` включительно, по порядку. */
  async findBetween(db: PrismaLike, from: string, to: string): Promise<Holiday[]> {
    return db.holiday.findMany({
      where: { date: { gte: toDbDate(from), lte: toDbDate(to) } },
      orderBy: { date: 'asc' },
    });
  }

  async findByDate(db: PrismaLike, date: string): Promise<Holiday | null> {
    return db.holiday.findUnique({ where: { date: toDbDate(date) } });
  }

  /** Вставка или замена — одной командой: два параллельных PUT на дату не дадут P2002. */
  async upsert(db: PrismaLike, date: string, dto: SaveHolidayDto): Promise<Holiday> {
    const data = { kind: dto.kind, replacesWeekday: dto.replacesWeekday, name: dto.name };
    return db.holiday.upsert({
      where: { date: toDbDate(date) },
      create: { date: toDbDate(date), ...data },
      update: data,
    });
  }

  /**
   * Удаляет и возвращает удалённую строку; `null` — даты нет (в том числе её
   * удалил параллельный запрос). `DELETE … RETURNING` одной командой.
   */
  async deleteByDate(db: PrismaLike, date: string): Promise<Holiday | null> {
    const rows = await db.$queryRaw<Array<{ kind: string; replaces_weekday: number | null; name: string }>>`
      DELETE FROM holidays WHERE date = ${date}::date RETURNING kind, replaces_weekday, name
    `;
    const row = rows[0];
    return row ? { date: toDbDate(date), kind: row.kind, replacesWeekday: row.replaces_weekday, name: row.name } : null;
  }

  /**
   * Добавляет строки, которых ещё нет: занятые даты пропускает
   * (`ON CONFLICT DO NOTHING`) — одной командой, без гонки «прочитал — вставил».
   */
  async createMissing(db: PrismaLike, rows: readonly HolidayRow[]): Promise<number> {
    const created = await db.holiday.createMany({
      data: rows.map((row) => ({ ...row, date: toDbDate(row.date) })),
      skipDuplicates: true,
    });
    return created.count;
  }
}
