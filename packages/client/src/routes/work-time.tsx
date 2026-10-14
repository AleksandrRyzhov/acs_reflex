import { dateOnlySchema, entityIdSchema } from '@reflex/shared';
import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/** Список id через запятую — как у отчётов; испорченное значение отбрасывается целиком. */
const idList = z
  .string()
  .refine((value) => value.split(',').every((id) => entityIdSchema.safeParse(id).success))
  .optional()
  .catch(undefined);

/**
 * Открытая вкладка — в URL (как у «Системы»): ссылка ведёт сразу на календарь.
 * Фильтры вкладки «Отсутствия» (шаг 152) — тоже в URL: «Все отсутствия» из
 * карточки сотрудника ведёт на вкладку уже с ним. Нет периода — текущий месяц.
 */
const workTimeSearchSchema = z.object({
  tab: z.enum(['schedules', 'calendar', 'absences']).optional().catch(undefined),
  from: dateOnlySchema.optional().catch(undefined),
  to: dateOnlySchema.optional().catch(undefined),
  departments: idList,
  personas: idList,
});

export type WorkTimeSearch = z.infer<typeof workTimeSearchSchema>;

export const workTimeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/work-time',
  validateSearch: (search): WorkTimeSearch => workTimeSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/work-time'), 'WorkTimeRouteComponent'),
});

export const workScheduleNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/work-time/schedules/new',
  component: lazyRouteComponent(() => import('../pages/workScheduleEditor'), 'WorkScheduleNewRouteComponent'),
});

export const workScheduleEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/work-time/schedules/$scheduleId',
  component: lazyRouteComponent(() => import('../pages/workScheduleEditor'), 'WorkScheduleEditRouteComponent'),
});
