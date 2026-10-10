import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const photoControlRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/photo-control',
  component: lazyRouteComponent(() => import('../pages/photo-control'), 'PhotoControlRouteComponent'),
});
