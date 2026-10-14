import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/** Открытая вкладка — в URL (как у «Системы»): ссылка ведёт сразу на календарь. «Отсутствия» — шаг 152. */
const workTimeSearchSchema = z.object({
  tab: z.enum(['schedules', 'calendar']).optional().catch(undefined),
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
