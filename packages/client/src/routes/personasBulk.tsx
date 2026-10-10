import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const personasBulkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/bulk',
  component: lazyRouteComponent(() => import('../pages/personasBulk'), 'PersonasBulkRouteComponent'),
});
