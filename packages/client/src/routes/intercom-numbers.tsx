import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';
import { intercomNumbersSearchSchema, type IntercomNumbersSearch } from './intercom-numbers.search';

export const intercomNumbersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/intercom/numbers',
  validateSearch: (search): IntercomNumbersSearch => intercomNumbersSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/intercom-numbers'), 'IntercomNumbersRouteComponent'),
});
