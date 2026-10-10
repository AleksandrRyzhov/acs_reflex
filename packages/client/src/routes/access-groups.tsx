import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const accessGroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/access-groups',
  component: lazyRouteComponent(() => import('../pages/access-groups'), 'AccessGroupsRouteComponent'),
});
