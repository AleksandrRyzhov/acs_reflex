import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';
import { territoriesSearchSchema, type TerritoriesSearch } from './territories.search';

export const territoriesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/territories',
  validateSearch: (search): TerritoriesSearch => territoriesSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/territories'), 'TerritoriesRouteComponent'),
});
