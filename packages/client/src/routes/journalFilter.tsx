import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { journalSearchSchema, type JournalSearch } from '../components/journal/journal-search';
import { rootRoute } from './root';

export const journalFilterRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/journal/filter',
  validateSearch: (search): JournalSearch => journalSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/journalFilter'), 'JournalFilterRouteComponent'),
});
