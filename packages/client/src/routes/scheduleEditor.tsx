import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const scheduleNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schedules/new',
  component: lazyRouteComponent(() => import('../pages/scheduleEditor'), 'ScheduleNewRouteComponent'),
});

export const scheduleEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schedules/$scheduleId',
  component: lazyRouteComponent(() => import('../pages/scheduleEditor'), 'ScheduleEditRouteComponent'),
});
