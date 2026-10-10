import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const remoteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/remote',
  component: lazyRouteComponent(() => import('../pages/remote'), 'RemoteRouteComponent'),
});
