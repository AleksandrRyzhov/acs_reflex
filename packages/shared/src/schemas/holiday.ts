import { z } from 'zod';
import { HOLIDAY_KINDS, HOLIDAY_YEAR_MAX, HOLIDAY_YEAR_MIN, type HolidayKind } from '../work-time/holidays';
import { directoryNameSchema } from './common';

const yearSchema = z.coerce
  .number('Укажите год')
  .int('Укажите год')
  .min(HOLIDAY_YEAR_MIN, `Год — от ${HOLIDAY_YEAR_MIN} до ${HOLIDAY_YEAR_MAX}`)
  .max(HOLIDAY_YEAR_MAX, `Год — от ${HOLIDAY_YEAR_MIN} до ${HOLIDAY_YEAR_MAX}`);

/** `GET /holidays?year=2027` — календарь одного года. */
export const holidayYearQuerySchema = z.object({ year: yearSchema });

/** `POST /holidays/fixed` — добавить неизменные праздники РФ года. */
export const addFixedHolidaysSchema = z.object({ year: yearSchema });

/**
 * `PUT /holidays/:date` — вставка или замена дня календаря (шаг 149).
 * Перенос `workday` ⇔ `replacesWeekday`: у других видов поле обнуляется, а не
 * отвергается — форма может прислать его при смене вида (как цикл у графика).
 */
export const saveHolidaySchema = z
  .object({
    kind: z.enum(HOLIDAY_KINDS),
    name: directoryNameSchema,
    replacesWeekday: z.number().int().min(1, 'День недели — от 1 до 7').max(7, 'День недели — от 1 до 7').nullish(),
  })
  .superRefine((holiday, ctx) => {
    if (holiday.kind === 'workday' && holiday.replacesWeekday == null) {
      ctx.addIssue({ code: 'custom', path: ['replacesWeekday'], message: 'Укажите, как какой день недели работают' });
    }
  })
  .transform((holiday) => ({
    ...holiday,
    replacesWeekday: holiday.kind === 'workday' ? (holiday.replacesWeekday ?? null) : null,
  }));

export type SaveHolidayDto = z.infer<typeof saveHolidaySchema>;

/** День производственного календаря. */
export interface HolidayItem {
  /** ГГГГ-ММ-ДД. */
  readonly date: string;
  readonly kind: HolidayKind;
  readonly replacesWeekday: number | null;
  readonly name: string;
}

/** Ответ `POST /holidays/fixed`: сколько дат добавлено (существующие не тронуты). */
export interface AddFixedHolidaysResult {
  readonly added: number;
}
