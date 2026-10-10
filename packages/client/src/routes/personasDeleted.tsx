import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const personasDeletedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/deleted',
  component: lazyRouteComponent(() => import('../pages/personasDeleted'), 'PersonasDeletedRouteComponent'),
});
