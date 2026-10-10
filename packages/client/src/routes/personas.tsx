import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { personaSearchSchema, type PersonaSearch } from './personas.search';
import { rootRoute } from './root';

export const personasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas',
  validateSearch: (search): PersonaSearch => personaSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/personas'), 'PersonasRouteComponent'),
});
