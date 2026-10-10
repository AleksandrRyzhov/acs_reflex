import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

export const personaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/$personaId',
  component: lazyRouteComponent(() => import('../pages/persona'), 'PersonaRouteComponent'),
});

interface NewPersonaSearch {
  /** Подразделение, подставляемое в форму (список был отфильтрован по нему, шаг 64). */
  departmentId?: string;
}

export const personaNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/personas/new',
  validateSearch: (search): NewPersonaSearch => ({
    departmentId: typeof search.departmentId === 'string' ? search.departmentId : undefined,
  }),
  component: lazyRouteComponent(() => import('../pages/persona'), 'PersonaNewRouteComponent'),
});
