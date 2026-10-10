import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { journalSearchSchema, type JournalSearch } from '../components/journal/journal-search';
import { rootRoute } from './root';

export const journalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/journal',
  validateSearch: (search): JournalSearch => journalSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/journal'), 'JournalRouteComponent'),
});
