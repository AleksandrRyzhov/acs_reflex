import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { presenceSearchSchema, type PresenceSearch } from './presence.search';
import { rootRoute } from './root';

export const presenceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/presence',
  validateSearch: (search): PresenceSearch => presenceSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/presence'), 'PresenceRouteComponent'),
});
