import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const departmentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/departments',
  component: lazyRouteComponent(() => import('../pages/departments'), 'DepartmentsRouteComponent'),
});
